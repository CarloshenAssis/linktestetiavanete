import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Context, MiddlewareHandler } from "hono";
import { clientIp, fail, jsonBody, type Env, type Session } from "./http";
import { hashToken, makePasswordHash, randomToken, signFilesToken, tokenPattern, verifyLogin, verifyPassword } from "./security";
import { countRequest } from "./rate-limits";

const cookieName = "__Host-tv_session";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;
const sessionSeconds = 30 * 24 * 60 * 60;
const loginWindow = 15 * 60 * 1000;
const incorrectLogin = "E-mail ou senha incorretos.";
const adminOnly = "Esta conta não tem acesso ao painel.";
const loginLimited = "Muitas tentativas. Espere 15 minutos e tente de novo.";

async function getSessionHash(c: Context<Env>) {
  const token = getCookie(c, cookieName);
  return token && tokenPattern.test(token) ? hashToken(token) : null;
}

async function getSession(c: Context<Env>) {
  const tokenHash = await getSessionHash(c);
  if (!tokenHash) return null;
  return c.env.DB.prepare(`
    SELECT sessions.token_hash, users.id, users.email, users.role
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).bind(tokenHash, Date.now()).first<Session>();
}

export const requireAdmin: MiddlewareHandler<Env> = async (c, next) => {
  const session = await getSession(c);
  if (!session) fail(401, "Entre novamente para acessar o painel.");
  if (session.role !== "admin") fail(403, adminOnly);
  c.set("session", session);
  await next();
};

export const auth = new Hono<Env>();

auth.post("/login", async (c) => {
  const body = jsonBody(c);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 255) : "";
  const password = typeof body.password === "string" && body.password.length <= 1024 ? body.password : "";

  const db = c.env.DB;
  const now = Date.now();
  const [ipKey, emailKey] = await Promise.all([
    hashToken(`login:ip:${clientIp(c)}`),
    hashToken(`login:email:${email}`),
  ]);
  const { results } = await db.prepare(`
    SELECT count FROM rate_limits
    WHERE window_start > ? AND ((key = ? AND count >= 5) OR (key = ? AND count >= 10))
  `).bind(now - loginWindow, ipKey, emailKey).all();
  if (results.length) fail(429, loginLimited);

  const user = email && email.length <= 254 && password
    ? await db.prepare("SELECT id, email, role, password_hash FROM users WHERE email = ?")
      .bind(email).first<Omit<Session, "token_hash"> & { password_hash: string }>()
    : null;
  const { valid, upgradedHash } = await verifyLogin(password, user?.password_hash);
  if (!user || !valid || user.role !== "admin") {
    const failedAt = Date.now();
    const [, ipAttempt, emailAttempt] = await db.batch([
      db.prepare("DELETE FROM rate_limits WHERE window_start <= ?").bind(failedAt - 60 * 60 * 1000),
      countRequest(db, ipKey, failedAt, loginWindow, 5),
      countRequest(db, emailKey, failedAt, loginWindow, 10),
    ]);
    if (!ipAttempt.meta.changes || !emailAttempt.meta.changes) fail(429, loginLimited);
    if (user && valid) fail(403, adminOnly);
    fail(401, incorrectLogin);
  }

  const token = randomToken();
  const hash = await hashToken(token);
  const signedIn = Date.now();
  const [, , created] = await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(signedIn),
    db.prepare(`
      UPDATE users SET password_hash = ?, last_sign_in_at = ?
      WHERE id = ? AND password_hash = ? AND role = 'admin'
    `).bind(upgradedHash ?? user.password_hash, new Date(signedIn).toISOString(), user.id, user.password_hash),
    db.prepare(`
      INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
      SELECT ?, ?, ?, ? WHERE changes() = 1
    `).bind(hash, user.id, signedIn, signedIn + sessionSeconds * 1000),
    db.prepare(`
      DELETE FROM sessions WHERE user_id = ? AND token_hash IN (
        SELECT token_hash FROM sessions WHERE user_id = ?
        ORDER BY created_at DESC, (token_hash = ?) DESC, token_hash DESC LIMIT -1 OFFSET 5
      )
    `).bind(user.id, user.id, hash),
  ]);
  if (!created.meta.changes) fail(401, incorrectLogin);
  setCookie(c, cookieName, token, { ...cookieOptions, maxAge: sessionSeconds });
  return c.json({ user: { email: user.email, role: user.role } });
});

auth.get("/me", async (c) => {
  const session = await getSession(c);
  return c.json({ user: session ? { email: session.email, role: session.role } : null });
});

auth.post("/logout", async (c) => {
  const hash = await getSessionHash(c);
  if (hash) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
  setCookie(c, cookieName, "", { ...cookieOptions, maxAge: 0 });
  return c.json({ ok: true });
});

auth.post("/password", requireAdmin, async (c) => {
  const session = c.get("session");
  const { current, next } = jsonBody(c);
  if (typeof next !== "string" || next.length < 10 || next.length > 1024) {
    fail(400, "A nova senha deve ter de 10 a 1.024 caracteres.");
  }
  const db = c.env.DB;
  const hash = await db.prepare("SELECT password_hash FROM users WHERE id = ?").bind(session.id).first<string>("password_hash");
  if (!hash || typeof current !== "string" || current.length > 1024 || !await verifyPassword(current, hash)) {
    fail(400, "A senha atual está incorreta.");
  }
  const [updated] = await db.batch([
    db.prepare(`
      UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ? AND role = 'admin'
        AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?)
    `).bind(await makePasswordHash(next), session.id, hash, session.token_hash, session.id, Date.now()),
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? AND changes() = 1")
      .bind(session.id, session.token_hash),
  ]);
  if (!updated.meta.changes) fail(409, "Não foi possível trocar a senha. Entre novamente e tente de novo.");
  return c.json({ ok: true });
});

auth.post("/files-token", requireAdmin, async (c) => {
  const secret = c.env.FILES_TOKEN_SECRET;
  if (!secret) fail(503, "A conexão com o backup ainda não foi configurada.");
  const { id, email } = c.get("session");
  const exp = Math.floor(Date.now() / 1000) + 10 * 60;
  const token = await signFilesToken(secret, { sub: id, email, role: "admin", exp });
  return c.json({ token, expires_at: new Date(exp * 1000).toISOString() });
});

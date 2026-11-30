import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

export type Session = { token_hash: string; id: string; email: string; role: "admin" | "user" };
export type Env = {
  Bindings: {
    DB: D1Database;
    BUCKET: R2Bucket;
    ASSETS: Fetcher;
    R2_PUBLIC_BASE: string;
    STORAGE_LIMIT_BYTES: string;
    FILES_TOKEN_SECRET?: string;
    PROXY_SECRET?: string;
    ALLOWED_ORIGINS?: string;
  };
  Variables: { session: Session; body: unknown };
};

export function fail(status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

/** Origins allowed to call the API: this Worker itself plus ALLOWED_ORIGINS (e.g. the Vercel proxy). */
export function allowedOrigins(request: Request, extra?: string): string[] {
  return [new URL(request.url).origin, ...(extra ?? "").split(",").map((o) => o.trim()).filter(Boolean)];
}

export function csrfAllowed(request: Request, extraOrigins?: string): boolean {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return true;
  const origin = request.headers.get("Origin");
  return request.headers.get("X-Requested-With") === "tiavanete"
    && (origin === null || allowedOrigins(request, extraOrigins).includes(origin));
}

function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when the request came through the Vercel proxy (it sets x-origin-secret = PROXY_SECRET). */
export function viaProxy(c: Context<Env>) {
  const secret = c.env.PROXY_SECRET;
  const given = c.req.header("x-origin-secret");
  return Boolean(secret && given && sameSecret(given, secret));
}

export function jsonBody(c: Context<Env>): Record<string, unknown> {
  const body = c.get("body");
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "Envie os dados em formato JSON.");
  }
  return body as Record<string, unknown>;
}

export function clientIp(c: Context<Env>) {
  // Behind the Vercel proxy every request comes from Vercel's IPs; Vercel overwrites x-real-ip with the visitor's IP.
  if (viaProxy(c)) return c.req.header("x-real-ip") ?? c.req.header("CF-Connecting-IP") ?? "local";
  return c.req.header("CF-Connecting-IP") ?? "local";
}

export function filePathValid(path: unknown): path is string {
  return typeof path === "string" && path.length <= 512 && !path.includes("..")
    && !/[^A-Za-z0-9._/-]/.test(path)
    && /^(mensagens|imagens|pdfs|covers|avatar|avatars)(\/[A-Za-z0-9._-]+)+$/.test(path)
    && !path.split("/").includes(".");
}

export function commentFields(body: Record<string, unknown>) {
  const name = typeof body.author_name === "string" ? body.author_name.trim() : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!name || [...name].length > 80 || name.includes("\0")) {
    fail(400, "Escreva seu nome com até 80 caracteres.");
  }
  if (!content || [...content].length > 1000 || content.includes("\0")) {
    fail(400, "Escreva um comentário com até 1.000 caracteres.");
  }
  return { author_name: name, content };
}

export const securityHeaders = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};

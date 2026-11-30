import { Hono } from "hono";
import { requireAdmin } from "./auth";
import { clientIp, commentFields, fail, filePathValid, jsonBody, type Env } from "./http";
import { countRequest } from "./rate-limits";
import { hashToken } from "./security";

const categories = new Set(["mensagens", "imagens", "pdfs"]);
const settingsKeys = new Set(["verse_of_day", "avatar_url"]);
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

function validPublicUrl(value: unknown, base: string): value is string {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith(`${base}/`)) return false;
  try {
    const url = new URL(value);
    return url.origin === base && url.pathname.length > 1 && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function optionalText(value: unknown, max: number) {
  if (value == null) return null;
  if (typeof value !== "string" || value.length > max || value.includes("\0")) {
    fail(400, "Confira os dados do material e tente de novo.");
  }
  return value;
}

export const content = new Hono<Env>();

content.get("/materials", async (c) => {
  const category = c.req.query("category");
  const db = c.env.DB;
  if (category !== undefined && !categories.has(category)) fail(400, "Categoria inválida.");
  const query = category === undefined
    ? db.prepare("SELECT * FROM materials ORDER BY julianday(created_at) DESC, created_at DESC")
    : db.prepare("SELECT * FROM materials WHERE category = ? ORDER BY julianday(created_at) DESC, created_at DESC").bind(category);
  return c.json((await query.all()).results);
});

content.post("/materials", requireAdmin, async (c) => {
  const body = jsonBody(c);
  const { category, file_path, file_url } = body;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || [...title].length > 200 || title.includes("\0")) fail(400, "Coloque um título de até 200 caracteres.");
  if (typeof category !== "string" || !categories.has(category)) fail(400, "Categoria inválida.");
  if (!filePathValid(file_path) || !validPublicUrl(file_url, c.env.R2_PUBLIC_BASE)) {
    fail(400, "Arquivo do material inválido.");
  }
  const cover = body.cover_url ?? null;
  if (cover !== null && !validPublicUrl(cover, c.env.R2_PUBLIC_BASE)) fail(400, "Imagem de capa inválida.");
  const size = body.file_size ?? null;
  if (size !== null && (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0)) {
    fail(400, "Tamanho de arquivo inválido.");
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(`
    INSERT INTO materials
      (id, title, category, description, file_path, file_url, file_name, file_size, mime_type, created_at, cover_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, title, category, optionalText(body.description, 50_000), file_path, file_url,
    optionalText(body.file_name, 512), size, optionalText(body.mime_type, 255), new Date().toISOString(), cover).run();
  return c.json({ id }, 201);
});

content.delete("/materials/:id", requireAdmin, async (c) => {
  await c.env.DB.prepare("DELETE FROM materials WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

content.post("/materials/:id/like", async (c) => {
  const id = c.req.param("id");
  const key = await hashToken(JSON.stringify([clientIp(c), id]));
  const now = Date.now();
  const db = c.env.DB;
  const [, , updated, current] = await db.batch<{ likes_count: number }>([
    db.prepare("DELETE FROM material_likes WHERE created_at <= ?").bind(now - day),
    db.prepare(`
      INSERT INTO material_likes (key, material_id, created_at)
      SELECT ?, id, ? FROM materials WHERE id = ? ON CONFLICT(key) DO NOTHING
    `).bind(key, now, id),
    // Only the request that just inserted the like row (same key and timestamp) increments the counter.
    db.prepare(`
      UPDATE materials SET likes_count = likes_count + 1
      WHERE id = ? AND EXISTS (SELECT 1 FROM material_likes WHERE key = ? AND created_at = ?)
      RETURNING likes_count
    `).bind(id, key, now),
    db.prepare("SELECT likes_count FROM materials WHERE id = ?").bind(id),
  ]);
  const result = updated.results[0] ?? current.results[0];
  if (!result) fail(404, "Material não encontrado.");
  return c.json(result);
});

content.get("/materials/:id/comments", async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT id, author_name, content, created_at FROM comments
    WHERE material_id = ? ORDER BY julianday(created_at) DESC, created_at DESC, id DESC
  `).bind(c.req.param("id")).all();
  return c.json(results);
});

content.post("/materials/:id/comments", async (c) => {
  const fields = commentFields(jsonBody(c));
  const materialId = c.req.param("id");
  const db = c.env.DB;
  const key = await hashToken(`comments:ip:${clientIp(c)}`);
  const now = Date.now();
  const id = crypto.randomUUID();
  const created_at = new Date(now).toISOString();
  const [, counter, inserted] = await db.batch([
    db.prepare("DELETE FROM rate_limits WHERE window_start <= ?").bind(now - hour),
    countRequest(db, key, now, hour, 10),
    db.prepare(`
      INSERT INTO comments (id, material_id, author_name, content, created_at)
      SELECT ?, id, ?, ?, ? FROM materials WHERE id = ? AND changes() = 1
    `).bind(id, fields.author_name, fields.content, created_at, materialId),
  ]);
  if (!counter.meta.changes) fail(429, "Você enviou muitos comentários. Tente de novo mais tarde.");
  if (!inserted.meta.changes) fail(404, "Material não encontrado.");
  return c.json({ id, ...fields, created_at }, 201);
});

content.delete("/comments/:id", requireAdmin, async (c) => {
  await c.env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

content.get("/settings", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT key, value FROM site_settings WHERE key IN (?, ?)")
    .bind(...settingsKeys).all<{ key: string; value: string }>();
  return c.json(Object.fromEntries(results.map(({ key, value }) => [key, value])));
});

content.put("/settings/:key", requireAdmin, async (c) => {
  const key = c.req.param("key");
  if (!settingsKeys.has(key)) fail(404, "Configuração não encontrada.");
  const { value } = jsonBody(c);
  if (typeof value !== "string" || value.length > 5000 || value.includes("\0")) {
    fail(400, "Confira o texto e tente de novo.");
  }
  if (key === "avatar_url" && value !== "" && !validPublicUrl(value, c.env.R2_PUBLIC_BASE)) {
    fail(400, "Foto de perfil inválida.");
  }
  await c.env.DB.prepare(`
    INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).bind(key, value, new Date().toISOString()).run();
  return c.json({ ok: true });
});

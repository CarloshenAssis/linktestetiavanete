import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { requireAdmin } from "./auth";
import { verifyFilesToken } from "./security";
import { fail, filePathValid, type Env } from "./http";
import { FILE_TOO_LARGE_MESSAGE, MAX_UPLOAD_BYTES } from "../../src/lib/upload-limits";

const usageCache = new WeakMap<R2Bucket, { used: number; expires: number }>();

async function bucketUsage(bucket: R2Bucket, useCache: boolean) {
  const cached = usageCache.get(bucket);
  if (useCache && cached && cached.expires > Date.now()) return cached.used;
  let used = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const item of page.objects) used += item.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  usageCache.set(bucket, { used, expires: Date.now() + 60_000 });
  return used;
}

// R2 cannot atomically check a bucket-wide total during put. Serialize writes
// through D1 so uploads in different Worker instances share the same limit.
async function withStorageLock<T>(env: Env["Bindings"], action: (signal: AbortSignal) => Promise<T>) {
  const now = Date.now();
  const owner = crypto.randomUUID();
  const lock = await env.DB.prepare(`
    INSERT INTO storage_lock (id, owner, expires_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
    WHERE expires_at <= ?
  `).bind(owner, now + 30 * 60_000, now).run();
  if (!lock.meta.changes) fail(409, "Já há uma alteração nos arquivos. Espere um pouco e tente de novo.");
  try {
    return await action(AbortSignal.timeout(25 * 60_000));
  } finally {
    usageCache.delete(env.BUCKET);
    await env.DB.prepare("DELETE FROM storage_lock WHERE id = 1 AND owner = ?").bind(owner).run().catch(() => {
      console.error("Não foi possível liberar o bloqueio do armazenamento.");
    });
  }
}

export const files = new Hono<Env>();

const requireAdminOrToken: MiddlewareHandler<Env> = async (c, next) => {
  const header = c.req.header("Authorization");
  if (!header) return requireAdmin(c, next);
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const claims = c.env.FILES_TOKEN_SECRET && token ? await verifyFilesToken(c.env.FILES_TOKEN_SECRET, token) : null;
  if (!claims) fail(401, "Entre novamente para acessar o painel.");
  c.set("session", { token_hash: "", id: claims.sub, email: claims.email, role: "admin" });
  await next();
};

files.use("*", requireAdminOrToken);

files.get("/usage", async (c) => c.json({
  used: await bucketUsage(c.env.BUCKET, true),
  limit: Number(c.env.STORAGE_LIMIT_BYTES),
}));

files.put("/", async (c) => {
  const path = c.req.query("path");
  if (!filePathValid(path)) fail(400, "Caminho do arquivo inválido.");
  const type = c.req.header("Content-Type");
  if (!type) fail(415, "Informe o tipo do arquivo.");
  const length = c.req.header("Content-Length");
  if (length !== undefined && !/^\d+$/.test(length)) fail(400, "Tamanho de arquivo inválido.");
  const body = c.req.raw.body;
  const declaredSize = length === undefined ? undefined : Number(length);
  if (declaredSize !== undefined && declaredSize > MAX_UPLOAD_BYTES) fail(413, FILE_TOO_LARGE_MESSAGE);
  if (!body && declaredSize !== 0) fail(400, "Escolha um arquivo para enviar.");

  return withStorageLock(c.env, async (signal) => {
    const bucket = c.env.BUCKET;
    const limit = Number(c.env.STORAGE_LIMIT_BYTES);
    const used = await bucketUsage(bucket, false);
    const previous = await bucket.head(path);
    let data = new ArrayBuffer(0);
    let size = declaredSize ?? 0;
    if (body && declaredSize === undefined) {
      let received = 0;
      const limited = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > MAX_UPLOAD_BYTES) fail(413, FILE_TOO_LARGE_MESSAGE);
          controller.enqueue(chunk);
        },
      }), { signal });
      data = await new Response(limited).arrayBuffer();
      size = data.byteLength;
    }
    if (used - (previous?.size ?? 0) + size > limit) {
      return c.json({ error: "O armazenamento está cheio. Libere espaço e tente de novo.", code: "storage_full" }, 413);
    }

    const options = { httpMetadata: { contentType: type, cacheControl: "public, max-age=31536000" } };
    if (body && declaredSize !== undefined && size > 0) {
      const { readable, writable } = new FixedLengthStream(size);
      const transfer = [
        body.pipeTo(writable, { signal }),
        bucket.put(path, readable, options),
      ] as const;
      try {
        await Promise.all(transfer);
      } finally {
        await Promise.allSettled(transfer);
      }
    } else {
      await bucket.put(path, data, options);
    }
    const url = `${c.env.R2_PUBLIC_BASE}/${path.split("/").map(encodeURIComponent).join("/")}`;
    return c.json({ path, url, size });
  });
});

files.delete("/", async (c) => {
  const path = c.req.query("path");
  if (!filePathValid(path)) fail(400, "Caminho do arquivo inválido.");
  await withStorageLock(c.env, () => c.env.BUCKET.delete(path));
  return c.json({ ok: true });
});

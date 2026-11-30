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
  };
  Variables: { session: Session; body: unknown };
};

export function fail(status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

export function csrfAllowed(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const origin = request.headers.get("Origin");
  return request.headers.get("X-Requested-With") === "tiavanete"
    && (origin === null || origin === new URL(request.url).origin);
}

export function jsonBody(c: Context<Env>): Record<string, unknown> {
  const body = c.get("body");
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "Envie os dados em formato JSON.");
  }
  return body as Record<string, unknown>;
}

export function clientIp(c: Context<Env>) {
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

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { auth } from "./auth";
import { content } from "./content";
import { files } from "./files";
import { csrfAllowed, fail, securityHeaders, type Env } from "./http";

const api = new Hono<Env>();
const limitJson = bodyLimit({
  maxSize: 256 * 1024,
  onError: () => fail(413, "Os dados enviados são grandes demais."),
});

api.use("*", async (c, next) => {
  for (const [name, value] of Object.entries(securityHeaders)) c.header(name, value);
  if (!csrfAllowed(c.req.raw)) fail(403, "Pedido bloqueado. Recarregue a página e tente de novo.");
  const readOnly = c.req.method === "GET" || c.req.method === "HEAD";
  const upload = c.req.method === "PUT" && c.req.path === "/api/files";
  const length = c.req.header("Content-Length");
  const hasBody = Boolean(c.req.raw.body) && (length === undefined ? Boolean(c.req.header("Transfer-Encoding")) : Number(length) > 0);
  if (!readOnly && !upload && hasBody) {
    const type = c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (type !== "application/json") fail(415, "Envie os dados em formato JSON.");
    return limitJson(c, async () => {
      try {
        c.set("body", await c.req.json());
      } catch {
        fail(400, "Os dados enviados são inválidos.");
      }
      await next();
    });
  }
  await next();
});

api.route("/auth", auth);
api.route("/files", files);
api.route("/", content);

const app = new Hono<Env>();
app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  console.error("Falha ao atender a API", c.req.method);
  return c.json({ error: "Algo deu errado. Tente de novo em alguns instantes." }, 500);
});
app.route("/api", api);
app.notFound((c) => {
  if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
    return c.json({ error: "Página não encontrada." }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;

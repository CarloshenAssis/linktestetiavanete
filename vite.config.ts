import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin, ViteBuilder } from "vite";

async function renderShell(builder: ViteBuilder, clientDir: string) {
  // TanStack's preview server also calls this entry with the shell header.
  // Render directly when the build environment forbids listening on localhost.
  const serverDir = builder.environments.ssr.config.build.outDir;
  process.env.TSS_PRERENDERING = "true";
  process.env.TSS_CLIENT_OUTPUT_DIR = clientDir;
  const { default: handler } = await import(pathToFileURL(resolve(serverDir, "server.js")).href);
  const response = await handler.fetch(new Request("http://localhost/", { headers: { "X-TSS_SHELL": "true" } }));
  if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
    throw new Error(`Falha ao gerar a página inicial (${response.status}).`);
  }
  await writeFile(resolve(clientDir, "index.html"), await response.text());
}

function staticShellHeaders(): Plugin {
  return {
    name: "tiavanete:static-shell",
    apply: "build",
    configResolved(config) {
      // TanStack Start 1.168 generates the SPA shell in this Vite hook.
      const postBuild = config.plugins.find((plugin) => plugin.name === "tanstack-start-core:post-build")?.buildApp;
      if (!postBuild || typeof postBuild === "function") {
        throw new Error("Etapa de geração da página do TanStack Start não encontrada.");
      }
      const generate = postBuild.handler;
      postBuild.handler = async function (builder) {
        const clientDir = builder.environments.client.config.build.outDir;
        try {
          await generate.call(this, builder);
        } catch (error) {
          const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
          if (cause?.syscall !== "listen" || !["EPERM", "EACCES"].includes(cause.code ?? "")) throw error;
          await renderShell(builder, clientDir);
        }
        const html = await readFile(resolve(clientDir, "index.html"), "utf8");
        const hashes = new Set([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
          .filter(([, attrs, code]) => !/\bsrc\s*=/i.test(attrs) && code)
          .map(([, , code]) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`));
        const headersPath = resolve(clientDir, "_headers");
        const headers = await readFile(headersPath, "utf8");
        await writeFile(headersPath, headers.replace("__TANSTACK_SHELL_HASHES__", [...hashes].join(" ")));
      };
    },
  };
}

export default defineConfig({
  nitro: false,
  tanstackStart: {
    spa: { enabled: true, prerender: { outputPath: "/index" } },
    server: { entry: "server" },
  },
  plugins: [staticShellHeaders()],
});

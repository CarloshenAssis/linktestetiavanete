import { afterEach, expect, test, vi } from "vitest";
import { uploadToR2 } from "./files";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("direct uploads share a token, renew it before expiry and discard it on a 401", async () => {
  vi.stubGlobal("window", { location: { origin: "https://tiavanete.vercel.app" } });
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  let issued = 0;
  let rejectUpload = false;
  const sentTokens: (string | null)[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, options: RequestInit) => {
    if (input === "/api/auth/files-token") {
      expect(options.method).toBe("POST");
      expect(options.credentials).toBe("same-origin");
      return Response.json({
        token: `token-${++issued}`,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      });
    }
    const url = new URL(input);
    if (url.pathname === "/usage") {
      return Response.json({ usedBytes: 0, limitBytes: 100, freeBytes: 100, objectCount: 0 });
    }
    sentTokens.push(new Headers(options.headers).get("Authorization"));
    return rejectUpload
      ? Response.json({ error: "Sessão inválida." }, { status: 401 })
      : Response.json({ path: "pdfs/arquivo.pdf", url: "https://example.com/arquivo.pdf", size: 1 });
  });
  const upload = () => uploadToR2("pdfs/arquivo.pdf", new Blob(["x"]), "application/pdf");

  await Promise.all([upload(), upload()]);
  expect(sentTokens).toEqual(["Bearer token-1", "Bearer token-1"]);

  clock.mockReturnValue(start + 541_000);
  rejectUpload = true;
  await expect(upload()).rejects.toThrow("Sessão inválida.");
  expect(sentTokens.at(-1)).toBe("Bearer token-2");

  rejectUpload = false;
  await upload();
  expect(sentTokens.at(-1)).toBe("Bearer token-3");
});

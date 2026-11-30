import { describe, expect, it } from "vitest";
import { commentFields, csrfAllowed, filePathValid } from "./http";

describe("caminhos no armazenamento", () => {
  it.each(["mensagens/post.txt", "imagens/post.png", "pdfs/paper.pdf", "pdfs/covers/capa.png", "covers/c.png", "avatar/f.png", "avatars/f.png"])(
    "aceita %s", (path) => expect(filePathValid(path)).toBe(true),
  );
  it.each([null, "", "pdfs", "pdfs/", "/pdfs/a", "pdfs/../a", "pdfs/./a", "pdfs//a",
    "pdfs/%2e%2e", "pdfs/a\\b", "pdfs/á.pdf", "pdfs/a b", "pdfs/a\n", "outros/a", "pdfs/" + "a".repeat(508)])(
    "recusa %s", (path) => expect(filePathValid(path)).toBe(false),
  );
});

describe("CSRF", () => {
  const url = "https://example.test/api/auth/login";
  it.each(["GET", "HEAD"])("aceita %s", (method) => {
    expect(csrfAllowed(new Request(url, { method }))).toBe(true);
  });
  it("exige o cabeçalho em escritas e confere a origem quando presente", () => {
    const request = (headers: Record<string, string>) => new Request(url, { method: "POST", headers });
    expect(csrfAllowed(request({}))).toBe(false);
    expect(csrfAllowed(request({ "X-Requested-With": "wrong" }))).toBe(false);
    expect(csrfAllowed(request({ "X-Requested-With": "tiavanete" }))).toBe(true);
    expect(csrfAllowed(request({ "X-Requested-With": "tiavanete", Origin: "https://example.test" }))).toBe(true);
    for (const origin of ["null", "http://example.test", "https://other.test", "https://example.test:8443"]) {
      expect(csrfAllowed(request({ "X-Requested-With": "tiavanete", Origin: origin }))).toBe(false);
    }
  });
});

describe("comentários", () => {
  it("tira espaços das pontas e aceita os limites", () => {
    expect(commentFields({ author_name: "  Maria  ", content: "  Obrigada! \n" }))
      .toEqual({ author_name: "Maria", content: "Obrigada!" });
    expect(commentFields({ author_name: "💗".repeat(80), content: "a".repeat(1000) }).content).toHaveLength(1000);
  });
  it.each([
    {}, { author_name: " ", content: "Bom dia" },
    { author_name: "a".repeat(81), content: "Bom dia" },
    { author_name: "Maria", content: " " },
    { author_name: "Maria", content: "b".repeat(1001) },
    { author_name: "Maria", content: 42 },
    { author_name: "Maria", content: "Oi\0" },
  ])("recusa dados inválidos %j", (body) => {
    expect(() => commentFields(body)).toThrow();
  });
});

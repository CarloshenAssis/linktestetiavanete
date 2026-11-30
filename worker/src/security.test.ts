import { hash } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { makePasswordHash, signFilesToken, verifyFilesToken, verifyLogin, verifyPassword } from "./security";

describe("senhas", () => {
  const password = "uma-senha-local-👍";

  it("aceita bcrypt nos formatos 2a, 2b e 2y", async () => {
    const original = await hash(password, 4);
    for (const prefix of ["$2a$", "$2b$", "$2y$"]) {
      const stored = prefix + original.slice(4);
      expect(await verifyPassword(password, stored)).toBe(true);
      expect(await verifyPassword("senha-incorreta", stored)).toBe(false);
    }
  });

  it("verifica PBKDF2 e rejeita hashes inválidos", async () => {
    const stored = await makePasswordHash(password);
    expect(stored).toMatch(/^pbkdf2\$100000\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/);
    expect(await verifyPassword(password, stored)).toBe(true);
    expect(await verifyPassword("senha-incorreta", stored)).toBe(false);
    expect(await verifyPassword(password, stored.replace("$100000$", "$100001$"))).toBe(false);
    expect(await verifyPassword(password, "pbkdf2$100000$?")).toBe(false);
    expect(await makePasswordHash(password)).not.toBe(stored);
  });

  it("gera um hash novo somente para um login bcrypt válido", async () => {
    const bcrypt = await hash(password, 4);
    const result = await verifyLogin(password, bcrypt);
    expect(result.valid).toBe(true);
    expect(result.upgradedHash).toMatch(/^pbkdf2\$/);
    expect(await verifyLogin(password, result.upgradedHash!)).toEqual({ valid: true, upgradedHash: null });
    expect(await verifyLogin("senha-incorreta", bcrypt)).toEqual({ valid: false, upgradedHash: null });
    expect(await verifyLogin(password)).toEqual({ valid: false, upgradedHash: null });
  });
});

describe("token para o backup", () => {
  it("valida a assinatura, os dados e a expiração", async () => {
    const claims = { sub: "id-local", email: "admin@example.test", role: "admin", exp: 1600 } as const;
    const token = await signFilesToken("segredo-do-teste", claims);
    expect(token).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
    expect(await verifyFilesToken("segredo-do-teste", token, 1000)).toEqual(claims);
    expect(await verifyFilesToken("segredo-do-teste", token, 1600)).toBeNull();
    expect(await verifyFilesToken("outro-segredo", token, 1000)).toBeNull();
    const [version, payload, signature] = token.split(".");
    expect(await verifyFilesToken("segredo-do-teste", `${version}.${payload}A.${signature}`, 1000)).toBeNull();
    expect(await verifyFilesToken("segredo-do-teste", `${token}.a`, 1000)).toBeNull();
  });
});

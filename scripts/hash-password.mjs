import { pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
if (password.length < 10) {
  console.error("Digite uma senha com pelo menos 10 caracteres pela entrada padrão.");
  process.exitCode = 1;
} else {
  const iterations = 100_000;
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  process.stdout.write(`pbkdf2$${iterations}$${salt.toString("base64")}$${hash.toString("base64")}\n`);
}

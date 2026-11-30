import { compare } from "bcryptjs";

const encoder = new TextEncoder();
const iterations = 100_000;
const bcryptPattern = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;

// Fixed, non-secret hashes used to take the same verification paths for missing accounts.
const dummyPbkdf2 = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const dummyBcrypt = "$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const hashToken = async (token: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(token)));
export const tokenPattern = /^[a-f0-9]{64}$/;

function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function passwordHash(password: string, salt: Uint8Array<ArrayBuffer>, count: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: count }, key, 256,
  ));
}

async function verifyPbkdf2(password: string, stored: string) {
  const [kind, count, salt, expected, extra] = stored.split("$");
  const rounds = Number(count);
  if (kind !== "pbkdf2" || extra !== undefined || !Number.isInteger(rounds) || rounds < 1 || rounds > iterations) return false;
  try {
    const saltBytes = fromBase64(salt);
    if (saltBytes.length !== 16 || fromBase64(expected).length !== 32) return false;
    return equal(base64(await passwordHash(password, saltBytes, rounds)), expected);
  } catch {
    return false;
  }
}

export async function makePasswordHash(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await passwordHash(password, salt, iterations);
  return `pbkdf2$${iterations}$${base64(salt)}$${base64(hash)}`;
}

export async function verifyPassword(password: string, stored: string) {
  if (bcryptPattern.test(stored)) return compare(password, stored);
  return verifyPbkdf2(password, stored);
}

export async function verifyLogin(password: string, stored?: string) {
  const legacy = stored !== undefined && bcryptPattern.test(stored);
  const [bcryptValid, pbkdf2Valid] = await Promise.all([
    compare(password, legacy ? stored : dummyBcrypt),
    verifyPbkdf2(password, !legacy && stored ? stored : dummyPbkdf2),
  ]);
  const valid = stored !== undefined && (legacy ? bcryptValid : pbkdf2Valid);
  return { valid, upgradedHash: valid && legacy ? await makePasswordHash(password) : null };
}

const base64url = (bytes: Uint8Array) => base64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromBase64url = (value: string) => fromBase64(value.replaceAll("-", "+").replaceAll("_", "/"));
type FilesClaims = { sub: string; email: string; role: "admin"; exp: number };

function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signFilesToken(secret: string, claims: FilesClaims) {
  const message = `v1.${base64url(encoder.encode(JSON.stringify(claims)))}`;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(message));
  return `${message}.${base64url(new Uint8Array(signature))}`;
}

export async function verifyFilesToken(secret: string, token: string, now = Math.floor(Date.now() / 1000)): Promise<FilesClaims | null> {
  const [version, payload, signature, extra] = token.split(".");
  if (version !== "v1" || extra !== undefined || !/^[\w-]+$/.test(payload ?? "") ||
      !/^[\w-]{43}$/.test(signature ?? "")) return null;
  try {
    const bytes = fromBase64url(signature);
    if (base64url(bytes) !== signature || !await crypto.subtle.verify("HMAC", await hmacKey(secret),
      bytes, encoder.encode(`v1.${payload}`))) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as FilesClaims;
    if (typeof claims.sub !== "string" || !claims.sub || typeof claims.email !== "string" || !claims.email ||
        claims.role !== "admin" || !Number.isSafeInteger(claims.exp) || claims.exp <= now) return null;
    return claims;
  } catch {
    return null;
  }
}

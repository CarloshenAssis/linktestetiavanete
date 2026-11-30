import { api, ApiError, AUTH_CHANGED } from "@/lib/api";
import { FILE_TOO_LARGE_MESSAGE, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

export { FILE_TOO_LARGE_MESSAGE, MAX_UPLOAD_BYTES };
const R2_PUBLIC_HOST = "pub-e9be11aeab4a431e8dc85a854ae160fe.r2.dev";
const DEFAULT_FILES_WORKER_URL = "https://tiavanete-files.carloshen.workers.dev";

export const STORAGE_FULL_MESSAGE =
  "O espaço do site acabou (limite de 5 GB). Apague materiais antigos ou fale com o Carlos antes de enviar mais.";

export interface StorageUsage {
  usedBytes: number;
  limitBytes: number;
  objectCount: number;
  freeBytes: number;
}

const usageEvents = new EventTarget();

export function onStorageUsageChange(refresh: () => void) {
  usageEvents.addEventListener("change", refresh);
  return () => usageEvents.removeEventListener("change", refresh);
}

function storageUsageChanged() {
  usageEvents.dispatchEvent(new Event("change"));
}

const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatBytes(bytes: number, minimumUnit: "B" | "MB" = "B"): string {
  if (bytes >= 1024 ** 3) return `${decimal.format(bytes / 1024 ** 3)} GB`;
  if (bytes >= 1024 ** 2 || minimumUnit === "MB") return `${decimal.format(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${decimal.format(bytes / 1024)} KB`;
  return `${decimal.format(bytes)} B`;
}

export interface StoredFile {
  path: string;
  url: string;
  size: number;
}

export function filesWorkerUrl(): string {
  const fromEnv = import.meta.env.VITE_FILES_WORKER_URL?.trim();
  return (fromEnv || DEFAULT_FILES_WORKER_URL).replace(/\/$/, "");
}

/** Object key for an R2 public URL, or null when the URL is not on this bucket. */
export function r2KeyFromPublicUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== R2_PUBLIC_HOST) return null;
    const key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    return key || null;
  } catch {
    return null;
  }
}

let cachedToken: { token: string; refreshAt: number } | undefined;
let pendingToken: Promise<string> | undefined;

if (typeof window !== "undefined") {
  window.addEventListener(AUTH_CHANGED, () => {
    cachedToken = undefined;
    pendingToken = undefined;
  });
}

export async function accessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.refreshAt) return cachedToken.token;
  if (!pendingToken) {
    const request = api<{ token: string; expires_at: string }>("/auth/files-token", { method: "POST" })
      .then(({ token, expires_at }) => {
        if (pendingToken === request) {
          cachedToken = { token, refreshAt: Date.parse(expires_at) - 60_000 };
        }
        return token;
      })
      .finally(() => {
        if (pendingToken === request) pendingToken = undefined;
      });
    pendingToken = request;
  }
  return pendingToken;
}

export function invalidateFilesToken(token: string) {
  if (cachedToken?.token === token) cachedToken = undefined;
}

function storageFullError() {
  storageUsageChanged();
  return new Error(STORAGE_FULL_MESSAGE);
}

async function workerError(res: Response): Promise<Error> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string") detail = body.error;
    else if (typeof body.message === "string") detail = body.message;
  } catch {
    detail = "";
  }
  if (detail) console.error("[arquivos]", res.status, detail);

  if (res.status === 401) return new Error("Sessão inválida ou expirada. Entre novamente.");
  if (res.status === 403) return new Error("Apenas administradores podem alterar os arquivos.");
  if (res.status === 413 && detail === "storage_full") return storageFullError();
  if (res.status === 413) return new Error(FILE_TOO_LARGE_MESSAGE);
  if (res.status === 400) return new Error("Caminho do arquivo inválido.");
  return new Error("Não foi possível concluir a operação no armazenamento. Tente de novo.");
}

export async function fetchStorageUsage(
  signal?: AbortSignal,
  fresh = false,
): Promise<StorageUsage> {
  const token = await accessToken();
  const url = new URL("/usage", filesWorkerUrl());
  if (fresh) url.searchParams.set("fresh", "1");
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (res.status === 401) invalidateFilesToken(token);
  if (!res.ok) throw await workerError(res);
  return res.json();
}

export async function checkStorageSpace(incomingBytes: number) {
  const usage = await fetchStorageUsage().catch(() => null);
  if (!usage || usage.usedBytes + incomingBytes <= usage.limitBytes) return;
  const fresh = await fetchStorageUsage(undefined, true).catch(() => null);
  if (!fresh || fresh.usedBytes + incomingBytes <= fresh.limitBytes) return;
  throw storageFullError();
}

/** Large files go straight to the Worker (not through the Vercel proxy). */
const FILES_ORIGIN = (import.meta.env.VITE_FILES_ORIGIN?.trim() || "https://tiavanete-app.carloshen.workers.dev").replace(/\/$/, "");

export async function uploadToR2(path: string, body: Blob, contentType: string): Promise<StoredFile> {
  if (body.size > MAX_UPLOAD_BYTES) throw new Error(FILE_TOO_LARGE_MESSAGE);
  await checkStorageSpace(body.size);
  let stored: StoredFile;
  if (typeof window !== "undefined" && window.location.origin !== FILES_ORIGIN) {
    const token = await accessToken();
    let response: Response;
    try {
      response = await fetch(`${FILES_ORIGIN}/api/files?path=${encodeURIComponent(path)}`, {
        method: "PUT",
        credentials: "omit",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": contentType || "application/octet-stream",
          "X-Requested-With": "tiavanete",
        },
        body,
      });
    } catch {
      throw new Error("Não foi possível enviar o arquivo. Confira sua internet e tente de novo.");
    }
    if (response.status === 401) invalidateFilesToken(token);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      if (response.status === 413 && data?.code === "storage_full") throw storageFullError();
      if (response.status === 413) throw new Error(typeof data?.error === "string" ? data.error : FILE_TOO_LARGE_MESSAGE);
      throw new Error(typeof data?.error === "string" ? data.error : "Não foi possível enviar o arquivo. Tente de novo.");
    }
    stored = data as StoredFile;
  } else {
    try {
      stored = await api<StoredFile>(`/files?path=${encodeURIComponent(path)}`, {
        method: "PUT",
        headers: { "Content-Type": contentType || "application/octet-stream" },
        body,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 413 && error.code === "storage_full") {
        throw storageFullError();
      }
      throw error;
    }
  }
  storageUsageChanged();
  return stored;
}

export async function deleteFromR2(path: string): Promise<void> {
  await api(`/files?path=${encodeURIComponent(path)}`, { method: "DELETE" });
  storageUsageChanged();
}

export function uploadExtension(name: string, fallback: string) {
  return name.match(/\.([a-z0-9]{1,16})$/i)?.[1] ?? fallback;
}

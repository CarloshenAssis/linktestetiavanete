import { api } from "@/lib/api";
import { FILE_TOO_LARGE_MESSAGE, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

export { FILE_TOO_LARGE_MESSAGE, MAX_UPLOAD_BYTES };
const R2_PUBLIC_HOST = "pub-e9be11aeab4a431e8dc85a854ae160fe.r2.dev";

export interface StoredFile {
  path: string;
  url: string;
  size: number;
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

/** Large files go straight to the Worker (not through the Vercel proxy). */
const FILES_ORIGIN = (import.meta.env.VITE_FILES_ORIGIN?.trim() || "https://tiavanete-app.carloshen.workers.dev").replace(/\/$/, "");

export async function uploadToR2(path: string, body: Blob, contentType: string): Promise<StoredFile> {
  if (body.size > MAX_UPLOAD_BYTES) throw new Error(FILE_TOO_LARGE_MESSAGE);
  if (typeof window !== "undefined" && window.location.origin !== FILES_ORIGIN) {
    const { token } = await api<{ token: string }>("/auth/files-token", { method: "POST" });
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
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      if (response.status === 413) throw new Error(typeof data?.error === "string" ? data.error : FILE_TOO_LARGE_MESSAGE);
      throw new Error(typeof data?.error === "string" ? data.error : "Não foi possível enviar o arquivo. Tente de novo.");
    }
    return data as StoredFile;
  }
  return api<StoredFile>(`/files?path=${encodeURIComponent(path)}`, {
    method: "PUT",
    headers: { "Content-Type": contentType || "application/octet-stream" },
    body,
  });
}

export async function deleteFromR2(path: string): Promise<void> {
  await api(`/files?path=${encodeURIComponent(path)}`, { method: "DELETE" });
}

export function uploadExtension(name: string, fallback: string) {
  return name.match(/\.([a-z0-9]{1,16})$/i)?.[1] ?? fallback;
}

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

export async function uploadToR2(path: string, body: Blob, contentType: string): Promise<StoredFile> {
  if (body.size > MAX_UPLOAD_BYTES) throw new Error(FILE_TOO_LARGE_MESSAGE);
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

import { api } from "@/lib/api";

export type MaterialCategory = "mensagens" | "imagens" | "pdfs";

export const MATERIAL_CATEGORY_LABELS: Record<MaterialCategory, string> = {
  mensagens: "Mensagens",
  imagens: "Imagens",
  pdfs: "PDFs",
};

export interface Material {
  id: string;
  title: string;
  category: MaterialCategory;
  description: string | null;
  file_path: string;
  file_url: string;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  cover_url: string | null;
  likes_count: number;
  created_at: string;
}

export const AVATAR_SETTING_KEY = "avatar_url";

type SiteSettings = Partial<Record<"verse_of_day" | typeof AVATAR_SETTING_KEY, string>>;

export async function fetchAvatarUrl(): Promise<string | null> {
  const settings = await api<SiteSettings>("/settings").catch(() => null);
  return settings?.avatar_url ?? null;
}

export async function fetchMaterials(category?: MaterialCategory, limit?: number) {
  const rows = await api<Material[]>(category ? `/materials?category=${category}` : "/materials");
  return limit ? rows.slice(0, limit) : rows;
}

export async function fetchVerse(): Promise<string> {
  const settings = await api<SiteSettings>("/settings").catch(() => null);
  return settings?.verse_of_day ?? "";
}

export function shareWhatsApp(title: string, url: string) {
  const text = encodeURIComponent(`${title}\n${url}`);
  window.open(`https://wa.me/?text=${text}`, "_blank");
}
export function shareFacebook(url: string) {
  window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, "_blank");
}

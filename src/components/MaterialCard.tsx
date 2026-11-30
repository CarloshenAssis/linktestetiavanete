import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Heart, MessageCircle, Share2, Download, FileText, X } from "lucide-react";
import { Material, shareWhatsApp, shareFacebook } from "@/lib/materials";
import { api, jsonRequest } from "@/lib/api";
import { toast } from "sonner";

export function MaterialCard({ material }: { material: Material }) {
  const [likes, setLikes] = useState(material.likes_count);
  const [liked, setLiked] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [lightbox, setLightbox] = useState(false);

  const url = material.file_url;

  async function handleLike() {
    if (liked) return;
    setLiked(true);
    setLikes((n) => n + 1);
    try {
      const result = await api<{ likes_count: number }>(`/materials/${material.id}/like`, { method: "POST" });
      setLikes(result.likes_count);
    } catch (error) {
      setLiked(false);
      setLikes((n) => n - 1);
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="cloud-card overflow-hidden flex flex-col">
      <div className="aspect-[4/3] bg-gradient-to-br from-sky to-pink relative overflow-hidden">
        {material.category === "imagens" && (
          <button
            type="button"
            onClick={() => setLightbox(true)}
            aria-label={`Ver "${material.title}" em tela cheia`}
            className="block w-full h-full cursor-zoom-in"
          >
            <img src={url} alt={material.title} loading="lazy" className="w-full h-full object-cover" />
          </button>
        )}
        {material.category === "pdfs" && (
          <a
            href={url}
            download={material.file_name ?? undefined}
            target="_blank"
            rel="noreferrer"
            aria-label={`Baixar "${material.title}"`}
            className="block w-full h-full cursor-pointer"
          >
            {material.cover_url ? (
              <img src={material.cover_url} alt={material.title} loading="lazy" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-primary-foreground">
                <FileText className="h-16 w-16 text-white/90" strokeWidth={1.5} />
                <span className="text-xs font-medium text-white/90 px-3 truncate max-w-full">{material.file_name}</span>
              </div>
            )}
          </a>
        )}
        {material.category === "mensagens" && (
          <button
            type="button"
            onClick={() => setLightbox(true)}
            aria-label={`Abrir "${material.title}"`}
            className="block w-full h-full cursor-pointer"
          >
            <div className="w-full h-full flex items-center justify-center p-4 text-center">
              <p className="font-display text-lg text-foreground/90 line-clamp-4">"{material.description ?? material.title}"</p>
            </div>
          </button>
        )}
      </div>
      <div className="p-4 flex-1 flex flex-col">
        <h3 className="font-display text-lg mb-1">{material.title}</h3>
        {material.description && material.category !== "mensagens" && (
          <p className="text-sm text-muted-foreground line-clamp-2 mb-2">{material.description}</p>
        )}
        <div className="mt-auto pt-3 flex items-center gap-1 flex-wrap">
          <button
            onClick={handleLike}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm transition ${liked ? "bg-pink/40" : "hover:bg-pink/20"}`}
          >
            <Heart className={`h-4 w-4 ${liked ? "fill-destructive text-destructive" : ""}`} />
            {likes}
          </button>
          <button
            onClick={() => setShowComments((s) => !s)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm hover:bg-primary/20 transition"
          >
            <MessageCircle className="h-4 w-4" /> Comentar
          </button>
          <button
            onClick={() => setShowShare((s) => !s)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm hover:bg-accent transition"
          >
            <Share2 className="h-4 w-4" /> Compartilhar
          </button>
          {material.category === "pdfs" && (
            <a
              href={url}
              download={material.file_name ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm bg-primary/80 text-primary-foreground hover:bg-primary transition"
            >
              <Download className="h-4 w-4" /> Baixar
            </a>
          )}
        </div>
        {showShare && (
          <div className="mt-2 flex gap-2 text-xs">
            <button onClick={() => shareWhatsApp(material.title, url)} className="flex-1 px-3 py-2 rounded-lg bg-[#25D366] text-white">WhatsApp</button>
            <button onClick={() => shareFacebook(url)} className="flex-1 px-3 py-2 rounded-lg bg-[#1877F2] text-white">Facebook</button>
          </div>
        )}
        {showComments && <Comments materialId={material.id} />}
      </div>
      {lightbox && (
        <Lightbox onClose={() => setLightbox(false)}>
          {material.category === "imagens" ? (
            <img
              src={url}
              alt={material.title}
              className="max-h-[90vh] max-w-[92vw] object-contain rounded-2xl shadow-2xl"
            />
          ) : (
            <div className="cloud-card bg-card max-w-lg w-[90vw] p-6 sm:p-8 text-center">
              <p className="font-display text-xl sm:text-2xl leading-snug">
                "{material.description ?? material.title}"
              </p>
              {material.description && (
                <p className="mt-4 text-sm text-muted-foreground">— {material.title}</p>
              )}
            </div>
          )}
        </Lightbox>
      )}
    </div>
  );
}

function Lightbox({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
    >
      <button
        onClick={onClose}
        aria-label="Fechar"
        className="absolute top-4 right-4 h-11 w-11 flex items-center justify-center rounded-full bg-white/90 text-foreground hover:bg-white transition shadow-lg"
      >
        <X className="h-5 w-5" />
      </button>
      <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center">
        {children}
      </div>
    </div>,
    document.body
  );
}

type Comment = { id: string; author_name: string; content: string; created_at: string };

function Comments({ materialId }: { materialId: string }) {
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [list, setList] = useState<Comment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [sending, setSending] = useState(false);
  const path = `/materials/${materialId}/comments` as const;

  useEffect(() => {
    let active = true;
    api<Comment[]>(path).then((comments) => {
      if (active) {
        setList(comments);
        setLoaded(true);
      }
    }).catch((error: Error) => { if (active) toast.error(error.message); });
    return () => { active = false; };
  }, [path]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !content.trim() || sending) return;
    setSending(true);
    try {
      const comment = await api<Comment>(path, jsonRequest("POST", { author_name: name, content }));
      setList((comments) => [comment, ...comments]);
      setContent("");
      toast.success("Comentário enviado!");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mt-3 border-t pt-3 space-y-3">
      <form onSubmit={submit} className="space-y-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Seu nome"
          className="w-full px-3 py-2 rounded-xl border border-input bg-background text-sm"
          maxLength={80}
        />
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Escreva um comentário..."
          className="w-full px-3 py-2 rounded-xl border border-input bg-background text-sm"
          rows={2}
          maxLength={1000}
        />
        <button disabled={!loaded || sending} className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Enviar</button>
      </form>
      <div className="space-y-2 max-h-48 overflow-y-auto">
        {list.map((c) => (
          <div key={c.id} className="text-sm bg-muted/60 rounded-xl px-3 py-2">
            <span className="font-semibold text-primary-foreground/80 text-foreground">{c.author_name}:</span>{" "}
            <span className="text-foreground/90">{c.content}</span>
          </div>
        ))}
        {loaded && list.length === 0 && <p className="text-xs text-muted-foreground">Seja o primeiro a comentar 💕</p>}
      </div>
    </div>
  );
}

import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { currentUser, logout } from "@/lib/api";
import { toast } from "sonner";

export function AdminOnly({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "admin" | "denied" | "error">("loading");

  useEffect(() => {
    let active = true;
    currentUser().then(({ user }) => {
      if (!active) return;
      if (!user) { navigate({ to: "/auth" }); return; }
      setStatus(user.role === "admin" ? "admin" : "denied");
    }).catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [navigate]);

  if (status === "admin") return children;
  if (status === "loading") return <div className="py-20 text-center text-muted-foreground">Carregando...</div>;
  if (status === "error") return (
    <div className="py-20 text-center text-muted-foreground">
      Não foi possível abrir o painel. Recarregue a página e tente de novo.
    </div>
  );

  return (
    <div className="py-20 text-center">
      <p className="text-muted-foreground">Esta conta não tem acesso ao painel.</p>
      <button onClick={async () => {
        try {
          await logout();
          navigate({ to: "/auth" });
        } catch (error) {
          toast.error((error as Error).message);
        }
      }} className="mt-4 px-4 py-2 rounded-full bg-primary text-primary-foreground">Sair</button>
    </div>
  );
}

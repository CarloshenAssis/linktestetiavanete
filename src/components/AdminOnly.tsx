import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { currentUser, logout } from "@/lib/api";
import { toast } from "sonner";

export function AdminOnly({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [access, setAccess] = useState<"loading" | "admin" | "denied">("loading");

  useEffect(() => {
    let active = true;
    async function checkAccess() {
      const { user } = await currentUser();
      if (!active) return;
      if (!user) {
        await navigate({ to: "/auth", replace: true });
        return;
      }
      setAccess(user.role === "admin" ? "admin" : "denied");
    }

    void checkAccess().catch(() => {
      if (active) setAccess("denied");
    });
    return () => {
      active = false;
    };
  }, [navigate]);

  if (access === "loading") {
    return (
      <p className="py-20 text-center text-lg" role="status">
        Carregando...
      </p>
    );
  }
  if (access === "denied") {
    return (
      <div className="py-20 text-center text-lg">
        <p>Sua conta não tem permissão de administrador.</p>
        <button
          onClick={async () => {
            try {
              await logout();
              await navigate({ to: "/auth", replace: true });
            } catch (error) {
              toast.error((error as Error).message);
            }
          }}
          className="mt-4 rounded-full bg-sky-800 px-6 py-3 font-semibold text-white hover:bg-sky-900"
        >
          Sair
        </button>
      </div>
    );
  }
  return children;
}

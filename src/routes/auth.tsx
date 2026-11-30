import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { currentUser, login } from "@/lib/api";
import { toast } from "sonner";
import avatar from "@/assets/vanete-avatar.png";

export const Route = createFileRoute("/auth")({
  head: () => ({ meta: [{ title: "Área restrita — Tia Vanete" }] }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    currentUser().then(({ user }) => {
      if (user?.role === "admin") navigate({ to: "/admin" });
    }).catch(() => {});
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await login(email, password);
      toast.success("Bem-vinda, Tia Vanete! 💕");
      navigate({ to: "/admin" });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="py-10 max-w-md mx-auto">
      <div className="cloud-card p-6 sm:p-8">
        <div className="text-center mb-6">
          <img src={avatar} alt="" className="h-20 w-20 rounded-full mx-auto bg-white ring-2 ring-primary" />
          <h1 className="font-display text-2xl mt-3">Área restrita</h1>
          <p className="text-sm text-muted-foreground">Acesso ao painel da Tia Vanete</p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor="login-email" className="text-sm font-medium block mb-1">E-mail</label>
            <input id="login-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)}
              className="w-full px-4 py-3 rounded-2xl border border-input bg-background" />
          </div>
          <div>
            <label htmlFor="login-password" className="text-sm font-medium block mb-1">Senha</label>
            <input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-2xl border border-input bg-background" />
          </div>
          <button disabled={loading} className="w-full py-3 rounded-2xl bg-primary text-primary-foreground font-medium soft-shadow disabled:opacity-50">
            {loading ? "Aguarde..." : "Entrar"}
          </button>
        </form>
      </div>
    </section>
  );
}

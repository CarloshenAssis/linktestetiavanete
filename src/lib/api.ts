export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
  }
}

export async function api<T = void>(path: `/${string}`, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("X-Requested-With", "tiavanete");
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers, credentials: "same-origin" });
  } catch {
    throw new Error("Não foi possível conectar. Confira sua internet e tente de novo.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(
      typeof data?.error === "string" ? data.error : "Não foi possível concluir. Tente de novo em instantes.",
      response.status,
      typeof data?.code === "string" ? data.code : undefined,
    );
  }
  return data as T;
}

export function jsonRequest(method: "POST" | "PUT", data: object): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

export function currentUser() {
  return api<{ user: { email: string; role: "admin" | "user" } | null }>("/auth/me");
}

export const AUTH_CHANGED = "tiavanete:auth-changed";

export async function login(email: string, password: string) {
  await api("/auth/login", jsonRequest("POST", { email, password }));
  window.dispatchEvent(new Event(AUTH_CHANGED));
}

export async function logout() {
  await api("/auth/logout", { method: "POST" });
  window.dispatchEvent(new Event(AUTH_CHANGED));
}

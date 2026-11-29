const BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
const TOKEN_KEY = "im_token";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export function apiBase() {
  return BASE;
}

function getToken(): string | null {
  return typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY);
}

export function hasToken(): boolean {
  return !!getToken();
}

export function setSession(token: string) {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function signOut() {
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem("im_active");
}

/** Throws unless signed in; callers redirect to /login. */
export async function ensureToken(): Promise<string> {
  const t = getToken();
  if (!t) throw new ApiError(401, "unauthorized", "Please sign in to continue.");
  return t;
}

export async function authRequest(path: "login" | "signup", body: { email: string; password: string; name?: string }) {
  let r: Response;
  try {
    r = await fetch(`${BASE}/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "network", "Cannot reach the server. Please try again in a moment.");
  }
  if (!r.ok) throw await parseError(r);
  const j = (await r.json()) as { token: string; user: { email: string; name: string } };
  setSession(j.token);
  return j.user;
}

async function parseError(r: Response): Promise<ApiError> {
  try {
    const j = await r.json();
    return new ApiError(r.status, j?.error?.code ?? "error", j?.error?.message ?? r.statusText, j?.error?.details);
  } catch {
    return new ApiError(r.status, "error", r.statusText || "Request failed");
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown; retried?: boolean } = {}): Promise<T> {
  const token = await ensureToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  let r: Response;
  try {
    r = await fetch(`${BASE}${path}`, { ...init, headers, body });
  } catch {
    throw new ApiError(0, "network", "Cannot reach the API server. Is the backend running?");
  }
  if (r.status === 401) {
    signOut(); // expired or invalid token: back to the sign-in page
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login") && !window.location.pathname.startsWith("/signup")) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
  }
  if (!r.ok) throw await parseError(r);
  if (r.status === 204) return undefined as T;
  return (await r.json()) as T;
}

export const get = <T,>(p: string) => api<T>(p);
export const post = <T,>(p: string, json?: unknown) => api<T>(p, { method: "POST", json: json ?? {} });
export const put = <T,>(p: string, json: unknown) => api<T>(p, { method: "PUT", json });
export const del = (p: string) => api<void>(p, { method: "DELETE" });

export async function upload(path: string, form: FormData) {
  return api<{ id: string }>(path, { method: "POST", body: form });
}

/** Authenticated file download (report exports need the bearer header, so plain links will not work). */
export async function download(path: string, filename: string) {
  const token = await ensureToken();
  const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw await parseError(r);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

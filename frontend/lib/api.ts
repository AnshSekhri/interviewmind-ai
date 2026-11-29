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

let tokenPromise: Promise<string> | null = null;

/** Guests get an anonymous account on first use; the signed token is kept in localStorage. */
export async function ensureToken(): Promise<string> {
  const existing = getToken();
  if (existing) return existing;
  tokenPromise ??= fetch(`${BASE}/api/auth/guest`, { method: "POST" })
    .then(async (r) => {
      if (!r.ok) throw new ApiError(r.status, "auth_failed", "Could not start a session with the server.");
      const j = (await r.json()) as { token: string };
      window.localStorage.setItem(TOKEN_KEY, j.token);
      return j.token;
    })
    .finally(() => {
      tokenPromise = null;
    });
  return tokenPromise;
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
  if (r.status === 401 && !init.retried) {
    window.localStorage.removeItem(TOKEN_KEY); // token expired or secret rotated: start a fresh guest session
    return api<T>(path, { ...init, retried: true });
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

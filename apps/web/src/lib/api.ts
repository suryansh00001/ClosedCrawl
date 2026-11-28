export interface AuthUser {
  userId: string;
  email: string;
  name: string;
  handle: string;
  avatarColor: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: "owner" | "admin" | "member" | "viewer";
}

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  redact_secrets: boolean;
  excluded_paths: string[];
  default_visibility: "team" | "private" | "public_link";
  role?: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const defaultHeaders: Record<string, string> = {};
  if (init?.body !== undefined && !(init.body instanceof FormData)) {
    defaultHeaders["content-type"] = "application/json";
  }
  const res = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      ...defaultHeaders,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg =
      typeof data === "object" && data && "error" in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export function getWebSocketUrl(): string {
  if (typeof window === "undefined") return "";
  const explicit = process.env.NEXT_PUBLIC_WS_URL;
  if (explicit) return explicit;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  if (process.env.NODE_ENV === "development") {
    return `${proto}//${window.location.hostname}:4000/ws`;
  }
  return `${proto}//${window.location.host}/ws`;
}

export function formatRelativeTime(iso: string | Date): string {
  const ts = typeof iso === "string" ? new Date(iso).getTime() : iso.getTime();
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatTokens(n: number | string | undefined): string {
  const num = Number(n ?? 0) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

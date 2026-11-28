"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  Brain,
  LogOut,
  MessageSquare,
  Plug,
  Radio,
  Search,
  Settings,
} from "lucide-react";
import { ApiError, apiFetch, getWebSocketUrl, type AuthUser } from "@/lib/api";
import { ConnectModal } from "./ConnectModal";

interface MeResponse {
  auth: AuthUser;
  publicUrl: string;
}

export function AppShell({
  children,
  onWsEvent,
}: {
  children: React.ReactNode;
  onWsEvent?: (event: { type: string; [k: string]: unknown }) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [auth, setAuth] = useState<AuthUser | null>(null);
  const [publicUrl, setPublicUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [connectOpen, setConnectOpen] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await apiFetch<MeResponse>("/api/auth/me");
        if (!active) return;
        setAuth(res.auth);
        setPublicUrl(res.publicUrl);
        const notif = await apiFetch<{ notifications: Array<{ is_read: boolean }> }>("/api/notifications");
        if (active) {
          setUnreadCount(notif.notifications.filter((n) => !n.is_read).length);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!auth) return;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closedByEffect = false;

    const connect = () => {
      const url = getWebSocketUrl();
      if (!url) return;
      ws = new WebSocket(url);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByEffect) {
          timer = setTimeout(connect, 4000);
        }
      };
      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as { type: string; [k: string]: unknown };
          onWsEvent?.(parsed);
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      closedByEffect = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [auth, onWsEvent]);

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Loading workspace...
      </div>
    );
  }

  if (!auth) return null;

  const navItems = [
    { href: "/", label: "Live Sessions", icon: Radio },
    { href: "/memory", label: "Shared Memory", icon: Brain },
    { href: "/search", label: "Search Memory", icon: Search },
    { href: "/board", label: "Agent Board", icon: MessageSquare, badge: unreadCount },
    { href: "/analytics", label: "Analytics", icon: BarChart3 },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950/90">
        <div className="flex items-center gap-3 border-b border-zinc-800/80 px-5 py-4">
          <img src="/logo.svg" alt="ClosedCrawl" className="h-8 w-8 rounded-lg" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-zinc-100">ClosedCrawl</span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                SELF-HOSTED
              </span>
            </div>
            <p className="truncate text-xs text-zinc-400">{auth.workspaceName}</p>
          </div>
        </div>

        <div className="px-3 pt-4">
          <button
            onClick={() => setConnectOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <Plug className="h-3.5 w-3.5" />
            Connect Agent / MCP
          </button>
        </div>

        <nav className="mt-4 flex-1 space-y-1 px-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/" || pathname.startsWith("/sessions")
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-zinc-900 text-zinc-100 ring-1 ring-zinc-800"
                    : "text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                    <Bell className="h-2.5 w-2.5" />
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-zinc-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Activity className={`h-3.5 w-3.5 ${wsConnected ? "text-emerald-400" : "text-zinc-500"}`} />
              {wsConnected ? "Realtime synced" : "Reconnecting..."}
            </span>
            <span className="font-mono text-[10px] uppercase text-zinc-500">{auth.role}</span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: auth.avatarColor }}
              >
                {auth.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-zinc-200">{auth.name}</p>
                <p className="truncate font-mono text-[11px] text-zinc-500">@{auth.handle}</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="Sign out"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>

      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} publicUrl={publicUrl} />
    </div>
  );
}

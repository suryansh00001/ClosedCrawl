"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { GitBranch, Laptop, MessageSquareText, Radio, RefreshCw, Sparkles } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AgentBadge, StatusPill } from "@/components/AgentBadge";
import { apiFetch, formatRelativeTime, formatTokens } from "@/lib/api";

interface SessionItem {
  id: string;
  title: string;
  agent_type: string;
  repo_name: string | null;
  branch: string | null;
  machine_name: string | null;
  status: string;
  visibility: string;
  author_name: string;
  author_handle: string;
  author_color: string;
  total_input_tokens: string | number;
  total_output_tokens: string | number;
  event_count: number;
  last_event_at: string;
}

export default function SessionsPage() {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [agentFilter, setAgentFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [repoFilter, setRepoFilter] = useState("");

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (agentFilter) qs.set("agentType", agentFilter);
      if (statusFilter) qs.set("status", statusFilter);
      if (repoFilter.trim()) qs.set("repo", repoFilter.trim());
      const res = await apiFetch<{ sessions: SessionItem[] }>(`/api/sessions?${qs.toString()}`);
      setSessions(res.sessions);
    } finally {
      setLoading(false);
    }
  }, [agentFilter, statusFilter, repoFilter]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleWsEvent = useCallback(
    (ev: { type: string; payload?: unknown }) => {
      if (ev.type === "session.updated" && ev.payload) {
        const updated = ev.payload as SessionItem;
        setSessions((prev) => {
          const rest = prev.filter((s) => s.id !== updated.id);
          return [updated, ...rest];
        });
      }
    },
    []
  );

  const liveCount = sessions.filter((s) => s.status === "live").length;

  return (
    <AppShell onWsEvent={handleWsEvent}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Team Agent Sessions</h1>
              {liveCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                  {liveCount} live now
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-zinc-400">
              Real-time transcripts, tool calls, and shared agent context across your team.
            </p>
          </div>
          <button
            onClick={() => void loadSessions()}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-emerald-500"
          >
            <option value="">All Agents</option>
            <option value="claude-code">Claude Code</option>
            <option value="codex">Codex CLI</option>
            <option value="cursor">Cursor</option>
            <option value="antigravity">Antigravity</option>
            <option value="custom">Custom</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-emerald-500"
          >
            <option value="">All Statuses</option>
            <option value="live">Live</option>
            <option value="completed">Completed</option>
            <option value="error">Error</option>
          </select>

          <input
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            placeholder="Filter by repo..."
            className="w-52 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 outline-none placeholder:text-zinc-500 focus:border-emerald-500"
          />
        </div>

        {!loading && sessions.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 p-10 text-center">
            <Sparkles className="mx-auto h-9 w-9 text-emerald-400" />
            <h2 className="mt-4 text-lg font-semibold text-zinc-100">No agent sessions recorded yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
              Click <span className="font-semibold text-emerald-300">Connect Agent / MCP</span> in the sidebar to
              link Claude Code, Codex, Cursor, or Antigravity, or run:
            </p>
            <pre className="mx-auto mt-4 max-w-lg overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-left font-mono text-xs text-zinc-300">
              {`closedcrawl setup\nclosedcrawl collect install --harness all --backfill auto\nclosedcrawl collect watch`}
            </pre>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {sessions.map((s) => (
              <Link
                key={s.id}
                href={`/sessions/${s.id}`}
                className="block rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5 transition hover:border-zinc-700 hover:bg-zinc-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill status={s.status} />
                      <AgentBadge agentType={s.agent_type} />
                      {s.repo_name && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                          {s.repo_name}
                        </span>
                      )}
                      {s.branch && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                          <GitBranch className="h-3 w-3" />
                          {s.branch}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2.5 truncate text-base font-semibold text-zinc-100">{s.title}</h3>
                  </div>

                  <div className="text-right text-xs text-zinc-400">
                    <p>{formatRelativeTime(s.last_event_at)}</p>
                    <p className="mt-1 font-mono text-[11px] text-zinc-500">
                      {s.event_count} events ·{" "}
                      {formatTokens(Number(s.total_input_tokens) + Number(s.total_output_tokens))} tok
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-3 text-xs text-zinc-400">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white"
                      style={{ backgroundColor: s.author_color || "#10b981" }}
                    >
                      {(s.author_name || "D").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="text-zinc-300">{s.author_name}</span>
                    <span className="font-mono text-zinc-500">@{s.author_handle}</span>
                  </div>

                  <div className="flex items-center gap-4 text-[11px] text-zinc-500">
                    {s.machine_name && (
                      <span className="inline-flex items-center gap-1">
                        <Laptop className="h-3 w-3" />
                        {s.machine_name}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <MessageSquareText className="h-3 w-3" />
                      {s.visibility === "public_link" ? "Shared publicly" : s.visibility}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

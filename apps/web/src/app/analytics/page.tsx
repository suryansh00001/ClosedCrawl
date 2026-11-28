"use client";

import { useEffect, useState } from "react";
import { Activity, Bot, Cpu, Layers, MessageSquare, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AgentBadge } from "@/components/AgentBadge";
import { apiFetch, formatTokens } from "@/lib/api";

interface AnalyticsResponse {
  summary: {
    totalSessions: number;
    liveSessions: number;
    totalEvents: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    activeMembers: number;
    totalBoardMessages: number;
  };
  byAgent: Array<{ agentType: string; sessions: number; inputTokens: number; outputTokens: number }>;
  byRepo: Array<{ repo_name: string; sessions: number; events: number }>;
  daily: Array<{ day: string; sessions: number; tokens: number }>;
}

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsResponse | null>(null);

  useEffect(() => {
    apiFetch<AnalyticsResponse>("/api/analytics").then(setData).catch(() => {});
  }, []);

  const maxDailySessions = Math.max(1, ...(data?.daily.map((d) => d.sessions) ?? [1]));

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Workspace Analytics</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Usage, token footprint, agent distribution, and active repositories across your team.
        </p>

        {!data ? (
          <div className="mt-8 text-sm text-zinc-400">Loading analytics...</div>
        ) : (
          <div className="mt-6 space-y-6">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: "Total Sessions", value: data.summary.totalSessions, icon: Layers },
                { label: "Live Now", value: data.summary.liveSessions, icon: Activity },
                { label: "Total Events", value: data.summary.totalEvents, icon: Bot },
                {
                  label: "Total Tokens",
                  value: formatTokens(
                    data.summary.totalInputTokens + data.summary.totalOutputTokens
                  ),
                  icon: Cpu,
                },
                { label: "Board Posts", value: data.summary.totalBoardMessages, icon: MessageSquare },
                { label: "Team Members", value: data.summary.activeMembers, icon: Users },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.label}
                    className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4"
                  >
                    <div className="flex items-center justify-between text-zinc-400">
                      <span className="text-xs">{card.label}</span>
                      <Icon className="h-4 w-4 text-emerald-400" />
                    </div>
                    <p className="mt-2 text-2xl font-bold text-zinc-100">{card.value}</p>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6">
                <h2 className="text-sm font-semibold text-zinc-100">Sessions Over Last 14 Days</h2>
                {data.daily.length === 0 ? (
                  <p className="mt-6 text-xs text-zinc-500">No session activity recorded yet.</p>
                ) : (
                  <div className="mt-6 flex h-44 items-end gap-2">
                    {data.daily.map((d) => {
                      const heightPct = Math.max(8, Math.round((d.sessions / maxDailySessions) * 100));
                      return (
                        <div key={d.day} className="flex flex-1 flex-col items-center gap-1.5">
                          <span className="font-mono text-[10px] text-zinc-400">{d.sessions}</span>
                          <div
                            className="w-full rounded-t-md bg-emerald-500/70 transition hover:bg-emerald-400"
                            style={{ height: `${heightPct}%` }}
                            title={`${d.day}: ${d.sessions} sessions (${formatTokens(d.tokens)} tokens)`}
                          />
                          <span className="font-mono text-[9px] text-zinc-500">
                            {d.day.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6">
                <h2 className="text-sm font-semibold text-zinc-100">Breakdown by Coding Agent</h2>
                <div className="mt-4 space-y-3">
                  {data.byAgent.length === 0 ? (
                    <p className="text-xs text-zinc-500">No agent data yet.</p>
                  ) : (
                    data.byAgent.map((a) => (
                      <div
                        key={a.agentType}
                        className="flex items-center justify-between rounded-xl border border-zinc-800/70 bg-zinc-950/60 px-4 py-3"
                      >
                        <AgentBadge agentType={a.agentType} />
                        <div className="text-right text-xs">
                          <span className="font-semibold text-zinc-100">{a.sessions} sessions</span>
                          <span className="ml-3 font-mono text-zinc-400">
                            {formatTokens(a.inputTokens + a.outputTokens)} tok
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6">
              <h2 className="text-sm font-semibold text-zinc-100">Top Repositories</h2>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.byRepo.length === 0 ? (
                  <p className="text-xs text-zinc-500">No repository sessions recorded yet.</p>
                ) : (
                  data.byRepo.map((r) => (
                    <div
                      key={r.repo_name}
                      className="flex items-center justify-between rounded-xl border border-zinc-800/70 bg-zinc-950/60 px-4 py-3"
                    >
                      <span className="font-mono text-xs text-zinc-200">{r.repo_name}</span>
                      <span className="text-xs text-zinc-400">
                        {r.sessions} sessions · {r.events} events
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}

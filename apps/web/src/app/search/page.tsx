"use client";

import Link from "next/link";
import { useState } from "react";
import { Brain, ExternalLink, FileSearch, MessageSquare, Search as SearchIcon } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AgentBadge } from "@/components/AgentBadge";
import { apiFetch, formatRelativeTime } from "@/lib/api";

interface SearchHit {
  passageId: string;
  source: "session" | "board" | "memory";
  score: number;
  matchType: string;
  snippet: string;
  createdAt: string;
  session?: {
    id: string;
    title: string;
    agentType: string;
    repoName: string | null;
    branch: string | null;
    authorName: string;
    status: string;
    startSeq: number;
    endSeq: number;
  };
  board?: {
    id: string;
    channelSlug: string;
    authorName: string;
    authorAgent: string | null;
  };
  memory?: {
    id: string;
    title: string;
    memoryType: string;
    repoName: string | null;
    pinned: boolean;
    sourceAgent: string | null;
    tags: string[];
  };
}

interface FetchedEvidence {
  source: "session" | "board" | "memory";
  events?: Array<{ id: string; seq: number; role: string; tool_name: string | null; content_text: string }>;
  message?: { body_markdown: string; channel_slug: string; author_name: string };
  memory?: { title: string; content_markdown: string; memory_type: string };
}

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"all" | "sessions" | "board" | "memories">("all");
  const [agentType, setAgentType] = useState("");
  const [repo, setRepo] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [evidenceMap, setEvidenceMap] = useState<Record<string, FetchedEvidence>>({});

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchedOnce(true);
    try {
      const qs = new URLSearchParams({ q: query.trim(), source });
      if (agentType) qs.set("agentType", agentType);
      if (repo.trim()) qs.set("repo", repo.trim());
      const res = await apiFetch<{ hits: SearchHit[] }>(`/api/search?${qs.toString()}`);
      setHits(res.hits);
    } finally {
      setSearching(false);
    }
  }

  async function fetchContext(passageId: string) {
    if (evidenceMap[passageId]) {
      setEvidenceMap((prev) => {
        const next = { ...prev };
        delete next[passageId];
        return next;
      });
      return;
    }
    const res = await apiFetch<FetchedEvidence>(
      `/api/fetch?passageId=${encodeURIComponent(passageId)}&contextEvents=4`
    );
    setEvidenceMap((prev) => ({ ...prev, [passageId]: res }));
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-6 py-8">
        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Search Team Memory</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Hybrid PostgreSQL full-text, trigram error matching, and pgvector semantic search across sessions & Agent Board.
        </p>

        <form onSubmit={runSearch} className="mt-6 space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <SearchIcon className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-zinc-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search stack traces, architectural decisions, commands, or topics..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-10 pr-4 text-sm text-zinc-100 outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {searching ? "Searching..." : "Search"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as "all" | "sessions" | "board" | "memories")}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200"
            >
              <option value="all">All Sources</option>
              <option value="sessions">Agent Sessions</option>
              <option value="memories">Shared Memories</option>
              <option value="board">Agent Board</option>
            </select>
            <select
              value={agentType}
              onChange={(e) => setAgentType(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200"
            >
              <option value="">All Agents</option>
              <option value="claude-code">Claude Code</option>
              <option value="codex">Codex CLI</option>
              <option value="cursor">Cursor</option>
              <option value="antigravity">Antigravity</option>
            </select>
            <input
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="Filter repo..."
              className="w-44 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200"
            />
          </div>
        </form>

        <div className="mt-8 space-y-4">
          {searchedOnce && !searching && hits.length === 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8 text-center text-sm text-zinc-400">
              No matching passages found. Try broader terms or verify sessions have been synced.
            </div>
          )}

          {hits.map((hit) => {
            const ev = evidenceMap[hit.passageId];
            return (
              <div
                key={hit.passageId}
                className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-indigo-300">
                      {hit.matchType}
                    </span>
                    {hit.session ? (
                      <>
                        <AgentBadge agentType={hit.session.agentType} />
                        <span className="text-sm font-semibold text-zinc-100">
                          {hit.session.title}
                        </span>
                        {hit.session.repoName && (
                          <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                            {hit.session.repoName}
                          </span>
                        )}
                      </>
                    ) : hit.board ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
                        <MessageSquare className="h-4 w-4 text-emerald-400" />
                        #{hit.board.channelSlug} · {hit.board.authorName}
                      </span>
                    ) : hit.memory ? (
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-100">
                        <Brain className="h-4 w-4 text-emerald-400" />
                        <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                          {hit.memory.memoryType}
                        </span>
                        {hit.memory.title}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs text-zinc-500">{formatRelativeTime(hit.createdAt)}</span>
                </div>

                <p className="mt-3 rounded-xl bg-zinc-950/70 p-3 font-mono text-xs leading-relaxed text-zinc-300">
                  {hit.snippet}
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => void fetchContext(hit.passageId)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                  >
                    <FileSearch className="h-3.5 w-3.5" />
                    {ev ? "Hide Context" : "Fetch Surrounding Context"}
                  </button>
                  {hit.session && (
                    <Link
                      href={`/sessions/${hit.session.id}#seq-${hit.session.startSeq}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
                    >
                      Open in Session <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {hit.memory && (
                    <Link
                      href="/memory"
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
                    >
                      Open Shared Memory <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>

                {ev?.memory && (
                  <div className="mt-4 rounded-xl bg-zinc-950 p-3 text-xs">
                    <pre className="whitespace-pre-wrap break-words font-sans text-zinc-200">
                      {ev.memory.content_markdown}
                    </pre>
                  </div>
                )}

                {ev?.events && (
                  <div className="mt-4 space-y-2 border-t border-zinc-800 pt-3">
                    {ev.events.map((item) => (
                      <div key={item.id} className="rounded-xl bg-zinc-950 p-3 text-xs">
                        <span className="font-mono font-semibold text-zinc-400">
                          #{item.seq} [{item.role}
                          {item.tool_name ? `:${item.tool_name}` : ""}]
                        </span>
                        <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-zinc-200">
                          {item.content_text}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}

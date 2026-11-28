"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Brain, Copy, Eye, Pin, PinOff, Plus, Sparkles, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, formatRelativeTime } from "@/lib/api";

type MemoryType = "decision" | "convention" | "architecture" | "bugfix" | "handoff" | "fact";

interface MemoryItem {
  id: string;
  memory_key: string | null;
  repo_name: string | null;
  memory_type: MemoryType;
  title: string;
  content_markdown: string;
  tags: string[];
  source_agent: string | null;
  source_session_id: string | null;
  pinned: boolean;
  author_name: string;
  author_handle: string;
  updated_at: string;
}

const TYPE_STYLES: Record<MemoryType, string> = {
  decision: "border-indigo-500/30 bg-indigo-500/15 text-indigo-300",
  convention: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
  architecture: "border-cyan-500/30 bg-cyan-500/15 text-cyan-300",
  bugfix: "border-amber-500/30 bg-amber-500/15 text-amber-300",
  handoff: "border-purple-500/30 bg-purple-500/15 text-purple-300",
  fact: "border-zinc-700 bg-zinc-800 text-zinc-300",
};

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [repoFilter, setRepoFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [recallMarkdown, setRecallMarkdown] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [repoName, setRepoName] = useState("");
  const [memoryType, setMemoryType] = useState<MemoryType>("decision");
  const [memoryKey, setMemoryKey] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [pinned, setPinned] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set("q", q.trim());
      if (repoFilter.trim()) qs.set("repo", repoFilter.trim());
      if (typeFilter) qs.set("memoryType", typeFilter);
      const res = await apiFetch<{ memories: MemoryItem[] }>(`/api/memories?${qs.toString()}`);
      setMemories(res.memories);
    } finally {
      setLoading(false);
    }
  }, [q, repoFilter, typeFilter]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const handleWsEvent = useCallback(
    (ev: { type: string }) => {
      if (ev.type === "memory.updated") {
        void loadMemories();
      }
    },
    [loadMemories]
  );

  async function saveNewMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await apiFetch("/api/memories", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          contentMarkdown: content.trim(),
          repoName: repoName.trim() || undefined,
          memoryType,
          memoryKey: memoryKey.trim() || undefined,
          tags,
          sourceAgent: "web-ui",
          pinned,
        }),
      });
      setTitle("");
      setContent("");
      setMemoryKey("");
      setTagsText("");
      setShowForm(false);
      await loadMemories();
    } finally {
      setSaving(false);
    }
  }

  async function togglePin(item: MemoryItem) {
    await apiFetch(`/api/memories/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ pinned: !item.pinned }),
    });
    await loadMemories();
  }

  async function removeMemory(id: string) {
    await apiFetch(`/api/memories/${id}`, { method: "DELETE" });
    await loadMemories();
  }

  async function previewRecall() {
    if (recallMarkdown !== null) {
      setRecallMarkdown(null);
      return;
    }
    const qs = new URLSearchParams();
    if (repoFilter.trim()) qs.set("repo", repoFilter.trim());
    if (q.trim()) qs.set("q", q.trim());
    const res = await apiFetch<{ contextMarkdown: string }>(`/api/memories/recall?${qs.toString()}`);
    setRecallMarkdown(res.contextMarkdown);
  }

  return (
    <AppShell onWsEvent={handleWsEvent}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Brain className="h-6 w-6 text-emerald-400" />
              <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Shared Agent Memory</h1>
            </div>
            <p className="mt-1 text-sm text-zinc-400">
              Persistent project decisions, conventions, bugfixes, and handoffs carried across every coding agent.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => void previewRecall()}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Eye className="h-3.5 w-3.5" />
              {recallMarkdown !== null ? "Hide Agent Context" : "Preview Recall Context"}
            </button>
            <button
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Memory
            </button>
          </div>
        </div>

        {recallMarkdown !== null && (
          <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                What Agents Receive From closedcrawl_memory_recall
              </p>
              <button
                onClick={() => void navigator.clipboard.writeText(recallMarkdown)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-200 hover:bg-emerald-500/25"
              >
                <Copy className="h-3 w-3" /> Copy Markdown
              </button>
            </div>
            <pre className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-xl border border-zinc-800 bg-zinc-950 p-4 font-mono text-xs text-zinc-200">
              {recallMarkdown}
            </pre>
          </div>
        )}

        {showForm && (
          <form
            onSubmit={saveNewMemory}
            className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 space-y-4"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-zinc-300">Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Always run pnpm db:migrate before integration tests"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-300">Type</label>
                <select
                  value={memoryType}
                  onChange={(e) => setMemoryType(e.target.value as MemoryType)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100"
                >
                  <option value="decision">decision</option>
                  <option value="convention">convention</option>
                  <option value="architecture">architecture</option>
                  <option value="bugfix">bugfix</option>
                  <option value="handoff">handoff</option>
                  <option value="fact">fact</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-300">Context / Details (Markdown)</label>
              <textarea
                required
                rows={4}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write the exact architectural rule, file paths, pitfalls, or current sprint handoff state..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 text-sm text-zinc-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <input
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="Repo (optional, blank = global)"
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100"
              />
              <input
                value={memoryKey}
                onChange={(e) => setMemoryKey(e.target.value)}
                placeholder="Stable key (optional, e.g. auth-flow)"
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-100"
              />
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Tags (comma-separated)"
                className="rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900"
                />
                Pin to always carry into new coding agent sessions
              </label>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Memory"}
              </button>
            </div>
          </form>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter memories..."
            className="w-64 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-100"
          />
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200"
          >
            <option value="">All Types</option>
            <option value="decision">Decisions</option>
            <option value="convention">Conventions</option>
            <option value="architecture">Architecture</option>
            <option value="bugfix">Bugfixes</option>
            <option value="handoff">Handoffs</option>
            <option value="fact">Facts</option>
          </select>
          <input
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            placeholder="Filter repo..."
            className="w-44 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
          />
        </div>

        {!loading && memories.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 p-10 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-emerald-400" />
            <h2 className="mt-3 text-base font-semibold text-zinc-100">No shared memories yet</h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs text-zinc-400">
              Click <span className="font-semibold text-emerald-300">Add Memory</span> above or ask any connected agent
              to save key architecture rules and handoffs using{" "}
              <code className="font-mono text-zinc-200">closedcrawl_memory_save</code>.
            </p>
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-4">
            {memories.map((m) => (
              <div
                key={m.id}
                className={`rounded-2xl border p-5 ${
                  m.pinned
                    ? "border-emerald-500/35 bg-emerald-500/5"
                    : "border-zinc-800 bg-zinc-900/50"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {m.pinned && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <Pin className="h-3 w-3" /> PINNED
                      </span>
                    )}
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] uppercase ${TYPE_STYLES[m.memory_type]}`}
                    >
                      {m.memory_type}
                    </span>
                    {m.repo_name && (
                      <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                        {m.repo_name}
                      </span>
                    )}
                    {m.source_agent && (
                      <span className="font-mono text-[11px] text-zinc-500">via {m.source_agent}</span>
                    )}
                    {m.memory_key && (
                      <span className="font-mono text-[11px] text-zinc-500">key:{m.memory_key}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <span>{formatRelativeTime(m.updated_at)}</span>
                    <button
                      onClick={() => void togglePin(m)}
                      title={m.pinned ? "Unpin" : "Pin"}
                      className="rounded-lg p-1.5 hover:bg-zinc-800 hover:text-emerald-300"
                    >
                      {m.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      onClick={() => void removeMemory(m.id)}
                      title="Delete memory"
                      className="rounded-lg p-1.5 hover:bg-zinc-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="mt-2.5 text-base font-semibold text-zinc-100">{m.title}</h3>
                <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-zinc-300">
                  {m.content_markdown}
                </pre>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {m.tags?.map((t) => (
                    <span key={t} className="rounded bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                      #{t}
                    </span>
                  ))}
                  {m.source_session_id && (
                    <Link
                      href={`/sessions/${m.source_session_id}`}
                      className="ml-auto text-emerald-400 hover:underline"
                    >
                      View source session
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

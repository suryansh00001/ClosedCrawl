"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  Globe,
  Send,
  Share2,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AgentBadge, StatusPill } from "@/components/AgentBadge";
import { apiFetch, formatRelativeTime, formatTokens } from "@/lib/api";

interface SessionEvent {
  id: string;
  seq: number;
  role: string;
  event_type: string;
  author_name: string | null;
  tool_name: string | null;
  content_text: string;
  payload_json: Record<string, unknown> | null;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
}

interface SessionComment {
  id: string;
  event_seq: number | null;
  body_markdown: string;
  is_steering: boolean;
  author_name: string;
  author_handle: string;
  author_color: string;
  created_at: string;
}

interface SessionDetail {
  id: string;
  title: string;
  agent_type: string;
  repo_name: string | null;
  branch: string | null;
  cwd: string | null;
  machine_name: string | null;
  status: string;
  visibility: "team" | "private" | "public_link";
  share_slug: string | null;
  author_name: string;
  total_input_tokens: string | number;
  total_output_tokens: string | number;
  started_at: string;
  events: SessionEvent[];
  comments: SessionComment[];
}

export default function SessionDetailPage() {
  const params = useParams<{ id: string }>();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [collapsedTools, setCollapsedTools] = useState<Record<number, boolean>>({});
  const [commentBody, setCommentBody] = useState("");
  const [isSteering, setIsSteering] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [savedMemory, setSavedMemory] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ session: SessionDetail }>(`/api/sessions/${params.id}`);
      setSession(res.session);
      if (res.session.share_slug && typeof window !== "undefined") {
        setShareUrl(`${window.location.origin}/share/${res.session.share_slug}`);
      }
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleWsEvent = useCallback(
    (ev: { type: string; sessionId?: string; payload?: unknown }) => {
      if (ev.sessionId !== params.id) return;
      if (ev.type === "session.event" || ev.type === "session.comment") {
        void load();
      }
    },
    [params.id, load]
  );

  async function togglePublicShare() {
    if (!session) return;
    const nextVis = session.visibility === "public_link" ? "team" : "public_link";
    const res = await apiFetch<{ session: SessionDetail; shareUrl: string | null }>(
      `/api/sessions/${session.id}/share`,
      {
        method: "PATCH",
        body: JSON.stringify({ visibility: nextVis }),
      }
    );
    setSession((prev) => (prev ? { ...prev, visibility: res.session.visibility, share_slug: res.session.share_slug } : prev));
    setShareUrl(res.shareUrl);
  }

  async function saveSessionToMemory() {
    if (!session) return;
    const summaryEvts = session.events
      .filter((e) => e.role === "assistant" || e.role === "user")
      .slice(-4)
      .map((e) => `[${e.role}] ${e.content_text.slice(0, 500)}`)
      .join("\n\n");
    await apiFetch("/api/memories", {
      method: "POST",
      body: JSON.stringify({
        title: session.title,
        contentMarkdown: summaryEvts || `Captured from ${session.agent_type} session.`,
        repoName: session.repo_name || undefined,
        memoryType: "handoff",
        sourceAgent: session.agent_type,
        sourceSessionId: session.id,
        pinned: true,
      }),
    });
    setSavedMemory(true);
    setTimeout(() => setSavedMemory(false), 2500);
  }

  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !commentBody.trim()) return;
    setPostingComment(true);
    try {
      const res = await apiFetch<{ comment: SessionComment }>(`/api/sessions/${session.id}/comments`, {
        method: "POST",
        body: JSON.stringify({
          bodyMarkdown: commentBody.trim(),
          isSteering,
        }),
      });
      setSession((prev) => (prev ? { ...prev, comments: [...prev.comments, res.comment] } : prev));
      setCommentBody("");
    } finally {
      setPostingComment(false);
    }
  }

  return (
    <AppShell onWsEvent={handleWsEvent}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to sessions
        </Link>

        {loading || !session ? (
          <div className="mt-8 text-sm text-zinc-400">{loading ? "Loading transcript..." : "Session not found"}</div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-4">
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={session.status} />
                    <AgentBadge agentType={session.agent_type} />
                    {session.repo_name && (
                      <span className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-300">
                        {session.repo_name}
                      </span>
                    )}
                    {session.branch && (
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-400">
                        <GitBranch className="h-3.5 w-3.5" />
                        {session.branch}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void saveSessionToMemory()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                    >
                      {savedMemory ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Brain className="h-3.5 w-3.5 text-emerald-400" />}
                      {savedMemory ? "Saved to Memory" : "Save to Shared Memory"}
                    </button>
                    <button
                      onClick={togglePublicShare}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${session.visibility === "public_link"
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                        }`}
                    >
                      {session.visibility === "public_link" ? (
                        <>
                          <Globe className="h-3.5 w-3.5" />
                          Public Link Active
                        </>
                      ) : (
                        <>
                          <Share2 className="h-3.5 w-3.5" />
                          Share Public Link
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <h1 className="mt-3 text-xl font-bold text-zinc-100">{session.title}</h1>
                <p className="mt-2 text-xs text-zinc-400">
                  Started by <span className="text-zinc-200">{session.author_name}</span> ·{" "}
                  {formatRelativeTime(session.started_at)} ·{" "}
                  {formatTokens(Number(session.total_input_tokens) + Number(session.total_output_tokens))} total tokens
                </p>

                {shareUrl && session.visibility === "public_link" && (
                  <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                    <span className="truncate font-mono">{shareUrl}</span>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(shareUrl);
                        setCopiedShare(true);
                        setTimeout(() => setCopiedShare(false), 1800);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600/30 px-2.5 py-1 text-emerald-100 hover:bg-emerald-600/50"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedShare ? "Copied" : "Copy"}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                {session.events.map((evt) => {
                  const isTool = evt.role === "tool_use" || evt.role === "tool_result";
                  const isUser = evt.role === "user";
                  const collapsed = isTool && (collapsedTools[evt.seq] ?? evt.content_text.length > 350);

                  return (
                    <div
                      key={evt.id}
                      id={`seq-${evt.seq}`}
                      className={`rounded-2xl border p-4 ${isUser
                          ? "border-indigo-500/30 bg-indigo-500/5"
                          : isTool
                            ? "border-zinc-800/80 bg-zinc-900/40"
                            : "border-zinc-800 bg-zinc-900/70"
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium">
                          {isUser ? (
                            <User className="h-3.5 w-3.5 text-indigo-400" />
                          ) : isTool ? (
                            evt.event_type === "command" ? (
                              <Terminal className="h-3.5 w-3.5 text-amber-400" />
                            ) : (
                              <Wrench className="h-3.5 w-3.5 text-cyan-400" />
                            )
                          ) : (
                            <Bot className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                          <span className="text-zinc-200">{evt.author_name || evt.role}</span>
                          {evt.tool_name && (
                            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                              {evt.tool_name}
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-zinc-500">#{evt.seq}</span>
                        </div>

                        {isTool && (
                          <button
                            onClick={() =>
                              setCollapsedTools((prev) => ({
                                ...prev,
                                [evt.seq]: !(prev[evt.seq] ?? evt.content_text.length > 350),
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                          >
                            {collapsed ? (
                              <>
                                <ChevronRight className="h-3.5 w-3.5" /> Expand
                              </>
                            ) : (
                              <>
                                <ChevronDown className="h-3.5 w-3.5" /> Collapse
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {!collapsed ? (
                        <pre className="mt-2.5 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-zinc-200">
                          {evt.content_text}
                        </pre>
                      ) : (
                        <p className="mt-2 truncate font-mono text-xs text-zinc-500">
                          {evt.content_text.slice(0, 140)}...
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4">
              <div className="sticky top-6 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Team Comments & Live Steering
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Leave notes or send steering guidance directly to connected CLI watchers.
                </p>

                <div className="mt-4 max-h-96 space-y-3 overflow-y-auto pr-1">
                  {session.comments.length === 0 ? (
                    <p className="text-xs text-zinc-500">No comments yet.</p>
                  ) : (
                    session.comments.map((c) => (
                      <div
                        key={c.id}
                        className={`rounded-xl border p-3 ${c.is_steering
                            ? "border-emerald-500/40 bg-emerald-500/10"
                            : "border-zinc-800 bg-zinc-950/70"
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-zinc-200">{c.author_name}</span>
                          {c.is_steering && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              STEERING
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs text-zinc-300">
                          {c.body_markdown}
                        </p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={submitComment} className="mt-4 space-y-3 border-t border-zinc-800 pt-4">
                  <textarea
                    rows={3}
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Comment on this session or steer the live agent..."
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                  />
                  <label className="flex items-center gap-2 text-xs text-zinc-300">
                    <input
                      type="checkbox"
                      checked={isSteering}
                      onChange={(e) => setIsSteering(e.target.checked)}
                      className="rounded border-zinc-700 bg-zinc-900"
                    />
                    Broadcast as Live Agent Steering
                  </label>
                  <button
                    type="submit"
                    disabled={postingComment || !commentBody.trim()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {postingComment ? "Sending..." : isSteering ? "Send Steering Note" : "Post Comment"}
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}

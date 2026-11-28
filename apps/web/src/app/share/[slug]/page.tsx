"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Bot, GitBranch, Terminal, User, Wrench } from "lucide-react";
import { AgentBadge, StatusPill } from "@/components/AgentBadge";
import { apiFetch, formatRelativeTime } from "@/lib/api";

interface SharedSession {
  id: string;
  title: string;
  agent_type: string;
  repo_name: string | null;
  branch: string | null;
  status: string;
  author_name: string;
  started_at: string;
  events: Array<{
    id: string;
    seq: number;
    role: string;
    event_type: string;
    author_name: string | null;
    tool_name: string | null;
    content_text: string;
  }>;
}

export default function PublicSharePage() {
  const params = useParams<{ slug: string }>();
  const [session, setSession] = useState<SharedSession | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch<{ session: SharedSession }>(`/api/share/${params.slug}`)
      .then((res) => setSession(res.session))
      .catch((err) => setError((err as Error).message));
  }, [params.slug]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 bg-zinc-950/90 px-6 py-4">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="ClosedCrawl" className="h-7 w-7 rounded-lg" />
            <span className="text-sm font-semibold">ClosedCrawl Shared Session</span>
          </div>
          <Link href="/" className="text-xs text-emerald-400 hover:underline">
            Open Workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-8">
        {error ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400">
            {error}
          </div>
        ) : !session ? (
          <div className="text-sm text-zinc-400">Loading shared transcript...</div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={session.status} />
                <AgentBadge agentType={session.agent_type} />
                {session.repo_name && (
                  <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-300">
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
              <h1 className="mt-3 text-xl font-bold">{session.title}</h1>
              <p className="mt-1 text-xs text-zinc-400">
                Shared by {session.author_name} · {formatRelativeTime(session.started_at)}
              </p>
            </div>

            {session.events.map((evt) => (
              <div key={evt.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  {evt.role === "user" ? (
                    <User className="h-3.5 w-3.5 text-indigo-400" />
                  ) : evt.role.startsWith("tool") ? (
                    evt.event_type === "command" ? (
                      <Terminal className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5 text-cyan-400" />
                    )
                  ) : (
                    <Bot className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  <span>{evt.author_name || evt.role}</span>
                  {evt.tool_name && (
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                      {evt.tool_name}
                    </span>
                  )}
                </div>
                <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm text-zinc-200">
                  {evt.content_text}
                </pre>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

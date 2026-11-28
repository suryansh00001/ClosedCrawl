"use client";

const AGENT_STYLES: Record<string, { label: string; badge: string }> = {
  "claude-code": {
    label: "Claude Code",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  codex: {
    label: "Codex CLI",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  cursor: {
    label: "Cursor",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  antigravity: {
    label: "Antigravity",
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  },
  custom: {
    label: "Custom Agent",
    badge: "bg-zinc-700/40 text-zinc-300 border-zinc-600/40",
  },
};

export function AgentBadge({ agentType }: { agentType: string }) {
  const style = AGENT_STYLES[agentType] ?? AGENT_STYLES.custom;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${style.badge}`}
    >
      {style.label}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
        LIVE
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">
        ERROR
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-zinc-700 bg-zinc-800/70 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300 uppercase">
      {status}
    </span>
  );
}

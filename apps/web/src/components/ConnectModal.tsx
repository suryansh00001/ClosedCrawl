"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Terminal, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

export function ConnectModal({
  open,
  onClose,
  publicUrl,
}: {
  open: boolean;
  onClose: () => void;
  publicUrl: string;
}) {
  const [token, setToken] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!open) return null;

  const cleanUrl = (publicUrl || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000")).replace(/\/+$/, "");
  const displayToken = token || "cc_pat_YOUR_TOKEN";

  async function mintToken() {
    setCreating(true);
    try {
      const res = await apiFetch<{ rawToken: string }>("/api/tokens", {
        method: "POST",
        body: JSON.stringify({ name: `agent-connect-${new Date().toISOString().slice(0, 10)}` }),
      });
      setToken(res.rawToken);
    } finally {
      setCreating(false);
    }
  }

  function copyText(key: string, val: string) {
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const cliSnippet = `closedcrawl setup --url ${cleanUrl} --token ${displayToken}
closedcrawl collect install --harness all --backfill auto
closedcrawl collect watch`;

  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        closedcrawl: {
          type: "http",
          url: `${cleanUrl}/mcp`,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const codexTomlSnippet = `[mcp_servers.closedcrawl]
command = "closedcrawl"
args = ["mcp"]
env = { CLOSEDCRAWL_URL = "${cleanUrl}", CLOSEDCRAWL_TOKEN = "${displayToken}" }`;

  const agentRulesSnippet = `## ClosedCrawl Shared Memory Rules
1. At the start of any task, call \`closedcrawl_memory_recall\` (with the repo name & task) to carry forward pinned conventions, decisions, and active handoffs.
2. Search past sessions and memories with \`closedcrawl_search\` before repeating investigations.
3. Before wrapping up, persist important decisions, gotchas, or handoff notes via \`closedcrawl_memory_save\`.`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-5 w-5 text-emerald-400" />
            <h2 className="text-lg font-semibold text-zinc-100">Connect Coding Agents & MCP</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-zinc-200">1. Generate an Agent / CLI Token</p>
                <p className="text-xs text-zinc-400">
                  Mints a `cc_pat_...` token scoped to your current workspace.
                </p>
              </div>
              <button
                onClick={mintToken}
                disabled={creating}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {creating ? "Generating..." : token ? "Generate New Token" : "Generate Token"}
              </button>
            </div>
            {token && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-mono text-xs text-emerald-200">
                <span className="truncate">{token}</span>
                <button
                  onClick={() => copyText("token", token)}
                  className="shrink-0 rounded px-2 py-1 text-emerald-300 hover:bg-emerald-500/20"
                >
                  {copiedKey === "token" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-200">
                2. CLI Setup & Live Transcript Watcher
              </p>
              <button
                onClick={() => copyText("cli", cliSnippet)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
              >
                {copiedKey === "cli" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900 p-3.5 font-mono text-xs text-zinc-200">
              {cliSnippet}
            </pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-200">
                3. MCP HTTP Config (Cursor, Antigravity, Claude Code)
              </p>
              <button
                onClick={() => copyText("mcp", mcpJsonSnippet)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
              >
                {copiedKey === "mcp" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900 p-3.5 font-mono text-xs text-zinc-200">
              {mcpJsonSnippet}
            </pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-200">4. Codex CLI (~/.codex/config.toml)</p>
              <button
                onClick={() => copyText("codex", codexTomlSnippet)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
              >
                {copiedKey === "codex" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900 p-3.5 font-mono text-xs text-zinc-200">
              {codexTomlSnippet}
            </pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-200">
                5. Auto-Carry Context Rules (paste into CLAUDE.md / AGENTS.md / .cursorrules)
              </p>
              <button
                onClick={() => copyText("rules", agentRulesSnippet)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
              >
                {copiedKey === "rules" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-zinc-800 bg-zinc-900 p-3.5 font-mono text-xs text-zinc-200">
              {agentRulesSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

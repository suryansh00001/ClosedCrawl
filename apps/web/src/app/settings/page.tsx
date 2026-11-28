"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Server, Shield, Trash2, UserPlus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, type WorkspaceSummary } from "@/lib/api";

interface Member {
  user_id: string;
  name: string;
  email: string;
  handle: string;
  role: string;
}

interface TokenItem {
  id: string;
  name: string;
  token_prefix: string;
  last_used_at: string | null;
  created_at: string;
}

interface HealthInfo {
  ok: boolean;
  db: boolean;
  pgvector: boolean;
  storage: boolean;
  embeddings: string;
  wsClients: number;
}

export default function SettingsPage() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [tokens, setTokens] = useState<TokenItem[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [wsName, setWsName] = useState("");
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [excludedText, setExcludedText] = useState("");
  const [newTokenName, setNewTokenName] = useState("");
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const loadAll = useCallback(async () => {
    const [me, mem, tok, hl] = await Promise.all([
      apiFetch<{ workspace: WorkspaceSummary }>("/api/auth/me"),
      apiFetch<{ members: Member[] }>("/api/workspaces/members"),
      apiFetch<{ tokens: TokenItem[] }>("/api/tokens"),
      apiFetch<HealthInfo>("/health"),
    ]);
    setWorkspace(me.workspace);
    setWsName(me.workspace.name);
    setRedactSecrets(me.workspace.redact_secrets);
    setExcludedText((me.workspace.excluded_paths || []).join("\n"));
    setMembers(mem.members);
    setTokens(tok.tokens);
    setHealth(hl);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveWorkspace(e: React.FormEvent) {
    e.preventDefault();
    const excludedPaths = excludedText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    await apiFetch("/api/workspaces/current", {
      method: "PATCH",
      body: JSON.stringify({
        name: wsName,
        redactSecrets,
        excludedPaths,
      }),
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    await loadAll();
  }

  async function createToken(e: React.FormEvent) {
    e.preventDefault();
    if (!newTokenName.trim()) return;
    const res = await apiFetch<{ rawToken: string }>("/api/tokens", {
      method: "POST",
      body: JSON.stringify({ name: newTokenName.trim() }),
    });
    setMintedToken(res.rawToken);
    setNewTokenName("");
    await loadAll();
  }

  async function revokeToken(id: string) {
    await apiFetch(`/api/tokens/${id}`, { method: "DELETE" });
    await loadAll();
  }

  async function generateInvite() {
    const res = await apiFetch<{ inviteUrl: string }>("/api/workspaces/invites", {
      method: "POST",
      body: JSON.stringify({ role: "member", expiresInDays: 7 }),
    });
    setInviteUrl(res.inviteUrl);
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl space-y-8 px-6 py-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Workspace Settings</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Manage team access, API/MCP tokens, secret redaction rules, and infrastructure status.
          </p>
        </div>

        {/* Infrastructure Health */}
        {health && (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Server className="h-4 w-4 text-emerald-400" />
              Self-Hosted Infrastructure Health
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "PostgreSQL", ok: health.db },
                { label: "pgvector Extension", ok: health.pgvector },
                { label: "S3 / RustFS Storage", ok: health.storage },
                { label: `Embeddings (${health.embeddings})`, ok: true },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-3 text-xs"
                >
                  <p className="text-zinc-400">{item.label}</p>
                  <p className={`mt-1 font-semibold ${item.ok ? "text-emerald-400" : "text-rose-400"}`}>
                    {item.ok ? "Connected" : "Unavailable"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Privacy & Workspace Settings */}
        {workspace && (
          <form
            onSubmit={saveWorkspace}
            className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Shield className="h-4 w-4 text-emerald-400" />
              Privacy & Secret Redaction
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-zinc-300">Workspace Name</label>
              <input
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={redactSecrets}
                onChange={(e) => setRedactSecrets(e.target.checked)}
                className="rounded border-zinc-700 bg-zinc-900"
              />
              Automatically redact API keys, JWTs, private keys, and DB passwords before storing
            </label>

            <div>
              <label className="mb-1.5 block text-xs text-zinc-300">
                Excluded Repos / Path Globs (one per line)
              </label>
              <textarea
                rows={3}
                value={excludedText}
                onChange={(e) => setExcludedText(e.target.value)}
                placeholder={"**/secrets-repo\n**/personal-*"}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-200"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              {savedNotice ? <Check className="h-3.5 w-3.5" /> : null}
              {savedNotice ? "Saved" : "Save Privacy Settings"}
            </button>
          </form>
        )}

        {/* API & MCP Tokens */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            Personal & Agent Tokens (CLI / MCP)
          </div>

          <form onSubmit={createToken} className="flex flex-wrap gap-2">
            <input
              value={newTokenName}
              onChange={(e) => setNewTokenName(e.target.value)}
              placeholder="e.g. Laptop Claude Code + Cursor"
              className="w-72 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs text-zinc-100"
            />
            <button
              type="submit"
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Mint Token
            </button>
          </form>

          {mintedToken && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 font-mono text-xs text-emerald-200">
              <span className="truncate">{mintedToken}</span>
              <button
                onClick={() => void navigator.clipboard.writeText(mintedToken)}
                className="inline-flex items-center gap-1 rounded bg-emerald-600/30 px-2 py-1"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
          )}

          <div className="space-y-2">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-medium text-zinc-200">{t.name}</span>
                  <span className="ml-2 font-mono text-zinc-500">{t.token_prefix}...</span>
                </div>
                <button
                  onClick={() => void revokeToken(t.id)}
                  className="inline-flex items-center gap-1 text-rose-400 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Revoke
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Team Roster & Invites */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-zinc-100">Team Members ({members.length})</h2>
            <button
              onClick={generateInvite}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Create Invite Link
            </button>
          </div>

          {inviteUrl && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 font-mono text-xs text-indigo-200">
              <span className="truncate">{inviteUrl}</span>
              <button
                onClick={() => void navigator.clipboard.writeText(inviteUrl)}
                className="inline-flex items-center gap-1 rounded bg-indigo-500/30 px-2 py-1"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
          )}

          <div className="space-y-2">
            {members.map((m) => (
              <div
                key={m.user_id}
                className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-2.5 text-xs"
              >
                <div>
                  <span className="font-medium text-zinc-200">{m.name}</span>
                  <span className="ml-2 font-mono text-zinc-500">@{m.handle}</span>
                  <span className="ml-2 text-zinc-500">({m.email})</span>
                </div>
                <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono uppercase text-zinc-300">
                  {m.role}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

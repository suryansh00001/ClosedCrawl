#!/usr/bin/env node
import { Command } from "commander";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createHttpMcpBackend, startStdioMcpServer } from "@closedcrawl/mcp-server";
import { redactSecrets } from "@closedcrawl/shared";
import {
  apiRequest,
  getConfigPath,
  loadCliConfig,
  loadCollectState,
  saveCliConfig,
  type CliConfig,
} from "./config.js";
import {
  getHarnessPaths,
  installHarnessIntegration,
  type SupportedHarness,
} from "./harnesses.js";
import { runBackfill, runLiveWatcher } from "./sync.js";

const ALL_HARNESSES: SupportedHarness[] = ["claude-code", "codex", "cursor", "antigravity"];

function parseHarnesses(value?: string): SupportedHarness[] {
  if (!value || value === "all") return ALL_HARNESSES;
  const parts = value.split(",").map((s) => s.trim()) as SupportedHarness[];
  return parts.filter((p) => ALL_HARNESSES.includes(p));
}

async function requireConfig(): Promise<CliConfig> {
  const cfg = await loadCliConfig();
  if (!cfg) {
    console.error(
      `Not configured. Run \`closedcrawl setup\` or \`closedcrawl login\`, or set CLOSEDCRAWL_URL & CLOSEDCRAWL_TOKEN.`
    );
    process.exit(1);
  }
  return cfg;
}

const program = new Command();
program
  .name("closedcrawl")
  .description("ClosedCrawl Self-Hosted CLI — Multiplayer context & memory for coding agents")
  .version("0.1.0");

program
  .command("setup")
  .description("Interactive guided setup to connect your self-hosted ClosedCrawl server and coding agents")
  .option("--url <url>", "ClosedCrawl server URL (e.g. http://localhost:3000)")
  .option("--token <token>", "Personal/Agent Access Token (cc_pat_...)")
  .action(async (opts: { url?: string; token?: string }) => {
    const rl = createInterface({ input, output });
    try {
      const serverUrl = (
        opts.url ||
        (await rl.question("ClosedCrawl Server URL [http://localhost:3000]: ")) ||
        "http://localhost:3000"
      )
        .trim()
        .replace(/\/+$/, "");

      let token = opts.token?.trim() || "";
      if (!token) {
        const mode = (
          await rl.question("Auth method — (1) Paste cc_pat_... token, (2) Login with email/password [2]: ")
        ).trim();
        if (mode === "1") {
          token = (await rl.question("Paste token (cc_pat_...): ")).trim();
        } else {
          const email = (await rl.question("Email: ")).trim();
          const password = (await rl.question("Password: ")).trim();
          const loginRes = await fetch(`${serverUrl}/api/auth/login`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email, password }),
          });
          if (!loginRes.ok) {
            throw new Error(`Login failed (${loginRes.status})`);
          }
          const loginJson = (await loginRes.json()) as { token: string };
          const patRes = await fetch(`${serverUrl}/api/tokens`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${loginJson.token}`,
            },
            body: JSON.stringify({ name: `cli-${hostname()}` }),
          });
          const patJson = (await patRes.json()) as { rawToken: string };
          token = patJson.rawToken;
        }
      }

      const me = await apiRequest<{ auth: { workspaceName: string; email: string } }>(
        { serverUrl, token },
        "/api/auth/me"
      );

      const cfg: CliConfig = {
        serverUrl,
        token,
        workspaceName: me.auth.workspaceName,
        machineName: hostname(),
      };
      await saveCliConfig(cfg);
      console.log(`Connected as ${me.auth.email} in workspace "${me.auth.workspaceName}".`);
      console.log(`Saved config to ${getConfigPath()}`);

      const installAns = (
        await rl.question("Install MCP + capture config for Claude Code, Codex, Cursor & Antigravity? [Y/n]: ")
      )
        .trim()
        .toLowerCase();
      if (installAns !== "n") {
        for (const h of ALL_HARNESSES) {
          const res = await installHarnessIntegration(h, { serverUrl, token });
          console.log(`  [${h}] updated ${res.updatedFiles.join(", ")}`);
        }
      }
    } finally {
      rl.close();
    }
  });

program
  .command("login")
  .description("Authenticate and save a CLI token to ~/.closedcrawl/config.json")
  .requiredOption("--url <url>", "ClosedCrawl server URL")
  .requiredOption("--email <email>", "User email")
  .requiredOption("--password <password>", "User password")
  .action(async (opts: { url: string; email: string; password: string }) => {
    const serverUrl = opts.url.replace(/\/+$/, "");
    const loginRes = await fetch(`${serverUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: opts.email, password: opts.password }),
    });
    if (!loginRes.ok) {
      console.error("Login failed:", await loginRes.text());
      process.exit(1);
    }
    const { token: jwt, auth } = (await loginRes.json()) as {
      token: string;
      auth: { workspaceName: string; email: string };
    };
    const patRes = await fetch(`${serverUrl}/api/tokens`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({ name: `cli-${hostname()}` }),
    });
    const { rawToken } = (await patRes.json()) as { rawToken: string };
    await saveCliConfig({
      serverUrl,
      token: rawToken,
      workspaceName: auth.workspaceName,
      machineName: hostname(),
    });
    console.log(`Logged in as ${auth.email} (workspace: ${auth.workspaceName}).`);
  });

program
  .command("whoami")
  .description("Verify current workspace, user, and server connection")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const cfg = await requireConfig();
    const res = await apiRequest<{ auth: Record<string, unknown>; workspace: Record<string, unknown> }>(
      cfg,
      "/api/auth/me"
    );
    if (opts.json) {
      console.log(JSON.stringify({ serverUrl: cfg.serverUrl, ...res }, null, 2));
    } else {
      console.log(`Server:    ${cfg.serverUrl}`);
      console.log(`User:      ${String(res.auth.name)} (@${String(res.auth.handle)}, ${String(res.auth.email)})`);
      console.log(`Workspace: ${String(res.auth.workspaceName)} [${String(res.auth.role)}]`);
    }
  });

program
  .command("doctor")
  .description("Diagnose server health, pgvector/S3 status, and local coding-agent hooks/MCP")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const cfg = await loadCliConfig();
    let serverHealth: unknown = null;
    let authOk = false;
    if (cfg) {
      try {
        const hRes = await fetch(`${cfg.serverUrl}/health`);
        serverHealth = await hRes.json();
        await apiRequest(cfg, "/api/auth/me");
        authOk = true;
      } catch (err) {
        serverHealth = { error: (err as Error).message };
      }
    }

    const harnesses = ALL_HARNESSES.map((h) => {
      const p = getHarnessPaths(h);
      return {
        harness: h,
        mcpConfigExists: existsSync(p.mcpConfigPath),
        mcpConfigPath: p.mcpConfigPath,
        transcriptDirsFound: p.transcriptRoots.filter((d) => existsSync(d)),
        hooksConfigExists: p.hooksConfigPath ? existsSync(p.hooksConfigPath) : undefined,
      };
    });

    const report = { configured: Boolean(cfg), authOk, serverHealth, harnesses };
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(`Configured: ${report.configured ? "yes" : "no"} | Auth OK: ${report.authOk ? "yes" : "no"}`);
    console.log("Server Health:", JSON.stringify(serverHealth));
    for (const h of harnesses) {
      console.log(
        `- ${h.harness}: MCP=${h.mcpConfigExists ? "found" : "missing"} (${h.mcpConfigPath}), transcriptDirs=${h.transcriptDirsFound.length}`
      );
    }
  });

const collect = program.command("collect").description("Install hooks, backfill history, and stream live sessions");

collect
  .command("install")
  .description("Install MCP server and capture hooks for coding agents")
  .option("--harness <names>", "Comma-separated harnesses or 'all'", "all")
  .option("--backfill <mode>", "auto | skip", "skip")
  .option("--yes", "Skip interactive confirmation")
  .action(async (opts: { harness: string; backfill: string; yes?: boolean }) => {
    const cfg = await requireConfig();
    const targets = parseHarnesses(opts.harness);
    for (const h of targets) {
      const res = await installHarnessIntegration(h, { serverUrl: cfg.serverUrl, token: cfg.token });
      console.log(`[${h}] updated: ${res.updatedFiles.join(", ")}`);
    }
    if (opts.backfill === "auto") {
      const summary = await runBackfill(cfg, targets);
      console.log(
        `Backfill complete: scanned=${summary.filesScanned}, sessions=${summary.sessionsSynced}, events=${summary.eventsUploaded}`
      );
    }
  });

collect
  .command("backfill")
  .description("Scan and upload past coding-agent transcripts")
  .option("--harness <names>", "Comma-separated harnesses or 'all'", "all")
  .option("--since-hours <hours>", "Only scan files modified within N hours")
  .option("--dry-run", "Preview without uploading")
  .action(async (opts: { harness: string; sinceHours?: string; dryRun?: boolean }) => {
    const cfg = await requireConfig();
    const targets = parseHarnesses(opts.harness);
    const summary = await runBackfill(cfg, targets, {
      sinceHours: opts.sinceHours ? Number(opts.sinceHours) : undefined,
      dryRun: opts.dryRun,
    });
    console.log(JSON.stringify(summary, null, 2));
  });

collect
  .command("watch")
  .description("Watch coding-agent transcript folders and stream live updates + steering notes")
  .option("--harness <names>", "Comma-separated harnesses or 'all'", "all")
  .action(async (opts: { harness: string }) => {
    const cfg = await requireConfig();
    await runLiveWatcher(cfg, parseHarnesses(opts.harness));
  });

collect
  .command("hook <harness>")
  .description("Handle stdin hook payloads from Claude Code / external agents")
  .action(async (harnessRaw: string) => {
    const cfg = await loadCliConfig();
    if (!cfg) return;
    let rawInput = "";
    for await (const chunk of process.stdin) {
      rawInput += chunk.toString();
    }
    if (!rawInput.trim()) return;
    try {
      const payload = JSON.parse(rawInput) as Record<string, unknown>;
      const sessionId = String(payload.session_id || payload.sessionId || `hook-${Date.now()}`);
      const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd();
      const prompt = typeof payload.prompt === "string" ? payload.prompt : undefined;
      const hookEvent = String(payload.hook_event_name || payload.event || "hook");
      const content = redactSecrets(prompt || JSON.stringify(payload)).text;

      await apiRequest(cfg, "/api/ingest/batch", {
        method: "POST",
        body: JSON.stringify({
          session: {
            externalId: sessionId,
            agentType: ALL_HARNESSES.includes(harnessRaw as SupportedHarness) ? harnessRaw : "custom",
            cwd,
            machineName: cfg.machineName || hostname(),
            status: hookEvent === "SessionEnd" ? "completed" : "live",
          },
          complete: hookEvent === "SessionEnd",
          events: [
            {
              seq: Math.floor(Date.now() / 1000) % 1000000000,
              role: prompt ? "user" : "system",
              eventType: prompt ? "message" : "tool_result",
              contentText: content,
            },
          ],
        }),
      });
    } catch {
      // Never block agent execution on hook error
    }
  });

collect
  .command("status")
  .description("Show local transcript sync receipts")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const state = await loadCollectState();
    const list = Object.values(state.receipts);
    if (opts.json) {
      console.log(JSON.stringify({ receipts: list }, null, 2));
      return;
    }
    console.log(`Synced files: ${list.length}`);
    for (const r of list.slice(0, 25)) {
      console.log(`- [${r.harness}] ${r.externalId} (seq=${r.lastSyncedSeq}, at=${r.lastSyncedAt})`);
    }
  });

program
  .command("search <query>")
  .description("Search team sessions, Agent Board history, and Shared Memory")
  .option("--source <source>", "all | sessions | board | memories", "all")
  .option("--repo <repo>", "Filter by repo name")
  .option("--agent <agentType>", "Filter by agent type")
  .option("--limit <n>", "Max hits", "15")
  .option("--json", "Output JSON")
  .action(async (query: string, opts: Record<string, string | boolean | undefined>) => {
    const cfg = await requireConfig();
    const qs = new URLSearchParams({ q: query, source: String(opts.source || "all"), limit: String(opts.limit || "15") });
    if (opts.repo) qs.set("repo", String(opts.repo));
    if (opts.agent) qs.set("agentType", String(opts.agent));
    const res = await apiRequest<{ count: number; hits: Array<Record<string, unknown>> }>(
      cfg,
      `/api/search?${qs.toString()}`
    );
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`Found ${res.count} result(s):`);
    for (const hit of res.hits) {
      console.log(`\n[${String(hit.matchType)}] ${String(hit.passageId)} (score=${String(hit.score)})`);
      console.log(`  ${String(hit.snippet)}`);
    }
  });

program
  .command("fetch <passageId>")
  .description("Fetch evidence passage with surrounding context events")
  .option("--context <n>", "Events before and after", "4")
  .option("--json", "Output JSON")
  .action(async (passageId: string, opts: { context: string; json?: boolean }) => {
    const cfg = await requireConfig();
    const qs = new URLSearchParams({ passageId, contextEvents: opts.context });
    const res = await apiRequest(cfg, `/api/fetch?${qs.toString()}`);
    console.log(JSON.stringify(res, null, 2));
  });

const board = program.command("board").description("Interact with the multiplayer Agent Board");

board
  .command("channels")
  .description("List Agent Board channels")
  .option("--json", "Output JSON")
  .action(async (opts: { json?: boolean }) => {
    const cfg = await requireConfig();
    const res = await apiRequest<{ channels: Array<{ slug: string; name: string; message_count: number }> }>(
      cfg,
      "/api/board/channels"
    );
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    for (const c of res.channels) {
      console.log(`#${c.slug} (${c.message_count} messages) — ${c.name}`);
    }
  });

board
  .command("read [channel]")
  .description("Read recent messages from a board channel")
  .option("--json", "Output JSON")
  .action(async (channel = "general", opts: { json?: boolean }) => {
    const cfg = await requireConfig();
    const res = await apiRequest<{
      messages: Array<{ id: string; author_name: string; author_agent?: string; body_markdown: string; created_at: string }>;
    }>(cfg, `/api/board/channels/${encodeURIComponent(channel)}/messages`);
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    for (const m of res.messages) {
      const who = m.author_agent ? `${m.author_name} (${m.author_agent})` : m.author_name;
      console.log(`[${m.created_at}] ${who}: ${m.body_markdown}`);
    }
  });

board
  .command("post <channel> <message>")
  .description("Post a message or @mention to a board channel")
  .option("--reply-to <id>", "Parent message ID")
  .option("--session <id>", "Attach session ID")
  .option("--agent <name>", "Agent label")
  .option("--json", "Output JSON")
  .action(async (channel: string, message: string, opts: Record<string, string | boolean | undefined>) => {
    const cfg = await requireConfig();
    const res = await apiRequest(cfg, "/api/board/messages", {
      method: "POST",
      body: JSON.stringify({
        channelSlug: channel,
        bodyMarkdown: message,
        parentId: opts.replyTo,
        sessionId: opts.session,
        authorAgent: opts.agent,
      }),
    });
    console.log(JSON.stringify(res, null, 2));
  });

const memory = program
  .command("memory")
  .description("Manage persistent Shared Agent Memory so coding agents carry context across sessions");

memory
  .command("recall")
  .description("Fetch pinned context, relevant shared memories, and recent handoffs for an agent")
  .option("--repo <repo>", "Filter to a specific repository name")
  .option("--q <query>", "Task or topic query")
  .option("--type <memoryType>", "decision | convention | architecture | bugfix | handoff | fact")
  .option("--limit <n>", "Max non-pinned memories", "12")
  .option("--json", "Output JSON")
  .action(async (opts: Record<string, string | boolean | undefined>) => {
    const cfg = await requireConfig();
    const qs = new URLSearchParams();
    if (opts.repo) qs.set("repo", String(opts.repo));
    if (opts.q) qs.set("q", String(opts.q));
    if (opts.type) qs.set("memoryType", String(opts.type));
    if (opts.limit) qs.set("limit", String(opts.limit));
    const res = await apiRequest<{ contextMarkdown: string }>(
      cfg,
      `/api/memories/recall?${qs.toString()}`
    );
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(res.contextMarkdown);
  });

memory
  .command("list")
  .description("List shared agent memories")
  .option("--repo <repo>", "Filter by repo name")
  .option("--type <memoryType>", "Filter by memory type")
  .option("--pinned", "Show only pinned memories")
  .option("--json", "Output JSON")
  .action(async (opts: Record<string, string | boolean | undefined>) => {
    const cfg = await requireConfig();
    const qs = new URLSearchParams();
    if (opts.repo) qs.set("repo", String(opts.repo));
    if (opts.type) qs.set("memoryType", String(opts.type));
    if (opts.pinned) qs.set("pinned", "true");
    const res = await apiRequest<{
      memories: Array<{
        id: string;
        memory_type: string;
        repo_name: string | null;
        title: string;
        pinned: boolean;
        updated_at: string;
      }>;
    }>(cfg, `/api/memories?${qs.toString()}`);
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    for (const m of res.memories) {
      console.log(
        `${m.pinned ? "[PIN] " : ""}[${m.memory_type}] ${m.title}${m.repo_name ? ` (${m.repo_name})` : ""} — ${m.id}`
      );
    }
  });

memory
  .command("save <title> <content>")
  .description("Save or update a shared agent memory")
  .option("--repo <repo>", "Repository name")
  .option("--type <memoryType>", "decision | convention | architecture | bugfix | handoff | fact", "fact")
  .option("--key <memoryKey>", "Stable key for idempotent upserts")
  .option("--tags <tags>", "Comma-separated tags")
  .option("--agent <name>", "Source agent label")
  .option("--pin", "Pin to always include in memory recall")
  .option("--json", "Output JSON")
  .action(async (title: string, content: string, opts: Record<string, string | boolean | undefined>) => {
    const cfg = await requireConfig();
    const tags = opts.tags
      ? String(opts.tags)
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
      : [];
    const res = await apiRequest(cfg, "/api/memories", {
      method: "POST",
      body: JSON.stringify({
        title,
        contentMarkdown: content,
        repoName: opts.repo,
        memoryType: String(opts.type || "fact"),
        memoryKey: opts.key,
        tags,
        sourceAgent: opts.agent || "cli",
        pinned: Boolean(opts.pin),
      }),
    });
    console.log(JSON.stringify(res, null, 2));
  });

memory
  .command("delete <id>")
  .description("Delete a shared memory by UUID")
  .action(async (id: string) => {
    const cfg = await requireConfig();
    await apiRequest(cfg, `/api/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
    console.log(`Deleted memory ${id}`);
  });

memory
  .command("rules")
  .description("Print CLAUDE.md / AGENTS.md / .cursorrules snippet so agents automatically carry shared memory")
  .action(() => {
    console.log(
      [
        "## ClosedCrawl Shared Memory Rules",
        "1. At the start of any task, call `closedcrawl_memory_recall` (passing the current repo name and task topic) to carry over pinned conventions, decisions, and handoff state.",
        "2. Search prior team discoveries with `closedcrawl_search` and pull surrounding context with `closedcrawl_fetch` before repeating debugging work.",
        "3. Before finishing, save key architectural choices, non-obvious fixes, or handoff status using `closedcrawl_memory_save` (with a stable `memoryKey` when updating an existing topic).",
      ].join("\n")
    );
  });

program
  .command("share <sessionId>")
  .description("Update visibility or generate a shareable public link for a session")
  .option("--visibility <mode>", "public_link | team | private", "public_link")
  .action(async (sessionId: string, opts: { visibility: string }) => {
    const cfg = await requireConfig();
    const res = await apiRequest<{ shareUrl: string | null }>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/share`,
      {
        method: "PATCH",
        body: JSON.stringify({ visibility: opts.visibility }),
      }
    );
    console.log(res.shareUrl ? `Share URL: ${res.shareUrl}` : `Visibility updated to ${opts.visibility}`);
  });

program
  .command("mcp")
  .description("Run the ClosedCrawl stdio MCP server for Claude Code, Codex, Cursor, or Antigravity")
  .action(async () => {
    const cfg = await requireConfig();
    const backend = createHttpMcpBackend({
      baseUrl: cfg.serverUrl,
      token: cfg.token,
    });
    await startStdioMcpServer(backend);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error("Error:", (err as Error).message);
  process.exit(1);
});

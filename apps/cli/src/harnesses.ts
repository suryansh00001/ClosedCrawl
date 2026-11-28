import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentType } from "@closedcrawl/shared";

export type SupportedHarness = "claude-code" | "codex" | "cursor" | "antigravity";

export interface HarnessPaths {
  harness: SupportedHarness;
  mcpConfigPath: string;
  transcriptRoots: string[];
  hooksConfigPath?: string;
}

export function getHarnessPaths(harness: SupportedHarness, home = homedir()): HarnessPaths {
  switch (harness) {
    case "claude-code":
      return {
        harness,
        mcpConfigPath: join(home, ".claude.json"),
        hooksConfigPath: join(home, ".claude", "settings.json"),
        transcriptRoots: [join(home, ".claude", "projects")],
      };
    case "codex":
      return {
        harness,
        mcpConfigPath: join(home, ".codex", "config.toml"),
        transcriptRoots: [join(home, ".codex", "sessions")],
      };
    case "cursor":
      return {
        harness,
        mcpConfigPath: join(home, ".cursor", "mcp.json"),
        transcriptRoots: [join(home, ".cursor", "transcripts")],
      };
    case "antigravity":
      return {
        harness,
        mcpConfigPath: join(home, ".gemini", "antigravity", "mcp_config.json"),
        transcriptRoots: [join(home, ".closedcrawl", "transcripts")],
      };
  }
}

export function mergeJsonMcpConfig(
  existingRaw: string | null,
  options: { serverUrl: string; token: string; mode: "http" | "stdio" }
): string {
  let obj: Record<string, unknown> = {};
  if (existingRaw && existingRaw.trim()) {
    try {
      obj = JSON.parse(existingRaw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  }
  const mcpServers =
    obj.mcpServers && typeof obj.mcpServers === "object"
      ? { ...(obj.mcpServers as Record<string, unknown>) }
      : {};

  if (options.mode === "http") {
    mcpServers.closedcrawl = {
      type: "http",
      url: `${options.serverUrl.replace(/\/+$/, "")}/mcp`,
      headers: {
        Authorization: `Bearer ${options.token}`,
      },
    };
  } else {
    mcpServers.closedcrawl = {
      command: "closedcrawl",
      args: ["mcp"],
      env: {
        CLOSEDCRAWL_URL: options.serverUrl.replace(/\/+$/, ""),
        CLOSEDCRAWL_TOKEN: options.token,
      },
    };
  }

  return `${JSON.stringify({ ...obj, mcpServers }, null, 2)}\n`;
}

export function mergeCodexTomlConfig(
  existingRaw: string | null,
  options: { serverUrl: string; token: string }
): string {
  const cleanUrl = options.serverUrl.replace(/\/+$/, "");
  const block = [
    "[mcp_servers.closedcrawl]",
    `command = "closedcrawl"`,
    `args = ["mcp"]`,
    `env = { CLOSEDCRAWL_URL = "${cleanUrl}", CLOSEDCRAWL_TOKEN = "${options.token}" }`,
  ].join("\n");

  if (!existingRaw || !existingRaw.trim()) {
    return `${block}\n`;
  }

  // Replace existing [mcp_servers.closedcrawl] section if present
  const sectionRegex = /\[mcp_servers\.closedcrawl\][\s\S]*?(?=\n\[|\s*$)/;
  if (sectionRegex.test(existingRaw)) {
    return `${existingRaw.replace(sectionRegex, block).trimEnd()}\n`;
  }
  return `${existingRaw.trimEnd()}\n\n${block}\n`;
}

export function mergeClaudeHooksConfig(existingRaw: string | null): string {
  let obj: Record<string, unknown> = {};
  if (existingRaw && existingRaw.trim()) {
    try {
      obj = JSON.parse(existingRaw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  }

  const hooks =
    obj.hooks && typeof obj.hooks === "object"
      ? { ...(obj.hooks as Record<string, unknown>) }
      : {};

  const hookEntry = {
    matcher: "*",
    hooks: [
      {
        type: "command",
        command: "closedcrawl collect hook claude-code",
      },
    ],
  };

  for (const eventName of ["UserPromptSubmit", "Stop", "SessionEnd"]) {
    const existingList = Array.isArray(hooks[eventName]) ? [...(hooks[eventName] as unknown[])] : [];
    const alreadyPresent = existingList.some((item) =>
      JSON.stringify(item).includes("closedcrawl collect hook")
    );
    if (!alreadyPresent) {
      existingList.push(hookEntry);
    }
    hooks[eventName] = existingList;
  }

  return `${JSON.stringify({ ...obj, hooks }, null, 2)}\n`;
}

export async function installHarnessIntegration(
  harness: SupportedHarness,
  options: { serverUrl: string; token: string; home?: string }
): Promise<{ updatedFiles: string[] }> {
  const paths = getHarnessPaths(harness, options.home);
  const updatedFiles: string[] = [];

  if (harness === "codex") {
    let existing: string | null = null;
    try {
      existing = await readFile(paths.mcpConfigPath, "utf8");
    } catch {
      // new file
    }
    const next = mergeCodexTomlConfig(existing, options);
    await mkdir(dirname(paths.mcpConfigPath), { recursive: true });
    await writeFile(paths.mcpConfigPath, next, "utf8");
    updatedFiles.push(paths.mcpConfigPath);
    return { updatedFiles };
  }

  // JSON MCP configs (Claude Code, Cursor, Antigravity)
  let existingMcp: string | null = null;
  try {
    existingMcp = await readFile(paths.mcpConfigPath, "utf8");
  } catch {
    // new file
  }
  const mode = harness === "cursor" || harness === "antigravity" ? "http" : "stdio";
  const nextMcp = mergeJsonMcpConfig(existingMcp, { ...options, mode });
  await mkdir(dirname(paths.mcpConfigPath), { recursive: true });
  await writeFile(paths.mcpConfigPath, nextMcp, "utf8");
  updatedFiles.push(paths.mcpConfigPath);

  if (harness === "claude-code" && paths.hooksConfigPath) {
    let existingHooks: string | null = null;
    try {
      existingHooks = await readFile(paths.hooksConfigPath, "utf8");
    } catch {
      // new file
    }
    const nextHooks = mergeClaudeHooksConfig(existingHooks);
    await mkdir(dirname(paths.hooksConfigPath), { recursive: true });
    await writeFile(paths.hooksConfigPath, nextHooks, "utf8");
    updatedFiles.push(paths.hooksConfigPath);
  }

  return { updatedFiles };
}

export async function walkTranscriptFiles(
  roots: string[],
  maxAgeHours?: number
): Promise<string[]> {
  const results: string[] = [];
  const cutoff = maxAgeHours ? Date.now() - maxAgeHours * 3600 * 1000 : 0;

  async function walk(dir: string) {
    if (!existsSync(dir)) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else if (ent.isFile() && /\.(jsonl|json|md)$/i.test(ent.name)) {
        if (cutoff > 0) {
          try {
            const st = await stat(full);
            if (st.mtimeMs < cutoff) continue;
          } catch {
            continue;
          }
        }
        results.push(full);
      }
    }
  }

  for (const r of roots) {
    await walk(r);
  }
  return results;
}

export function harnessToAgentType(harness: SupportedHarness): AgentType {
  return harness;
}

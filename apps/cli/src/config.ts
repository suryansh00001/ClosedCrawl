import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface CliConfig {
  serverUrl: string;
  token: string;
  workspaceName?: string;
  machineName?: string;
  watchDirs?: string[];
}

export interface SyncReceipt {
  filePath: string;
  harness: string;
  externalId: string;
  sessionId?: string;
  lastSyncedSeq: number;
  lastSyncedAt: string;
  mtimeMs: number;
}

export interface CollectState {
  receipts: Record<string, SyncReceipt>;
}

export function getClosedCrawlHome(): string {
  return process.env.CLOSEDCRAWL_HOME || join(homedir(), ".closedcrawl");
}

export function getConfigPath(): string {
  return join(getClosedCrawlHome(), "config.json");
}

export function getStatePath(): string {
  return join(getClosedCrawlHome(), "collect-state.json");
}

export async function loadCliConfig(): Promise<CliConfig | null> {
  const envUrl = process.env.CLOSEDCRAWL_URL?.trim();
  const envToken = process.env.CLOSEDCRAWL_TOKEN?.trim();

  let fileCfg: Partial<CliConfig> = {};
  try {
    const raw = await readFile(getConfigPath(), "utf8");
    fileCfg = JSON.parse(raw) as Partial<CliConfig>;
  } catch {
    // no config file yet
  }

  const serverUrl = (envUrl || fileCfg.serverUrl || "").replace(/\/+$/, "");
  const token = envToken || fileCfg.token || "";
  if (!serverUrl || !token) return null;

  return {
    serverUrl,
    token,
    workspaceName: fileCfg.workspaceName,
    machineName: fileCfg.machineName,
    watchDirs: fileCfg.watchDirs,
  };
}

export async function saveCliConfig(cfg: CliConfig): Promise<void> {
  const path = getConfigPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(cfg, null, 2), "utf8");
}

export async function loadCollectState(): Promise<CollectState> {
  try {
    const raw = await readFile(getStatePath(), "utf8");
    const parsed = JSON.parse(raw) as CollectState;
    return { receipts: parsed.receipts ?? {} };
  } catch {
    return { receipts: {} };
  }
}

export async function saveCollectState(state: CollectState): Promise<void> {
  const path = getStatePath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(state, null, 2), "utf8");
}

export async function apiRequest<T = unknown>(
  cfg: Pick<CliConfig, "serverUrl" | "token">,
  path: string,
  init?: RequestInit
): Promise<T> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${cfg.token}`,
  };
  if (init?.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const res = await fetch(`${cfg.serverUrl}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const errMsg =
      typeof json === "object" && json && "error" in json
        ? String((json as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return json as T;
}

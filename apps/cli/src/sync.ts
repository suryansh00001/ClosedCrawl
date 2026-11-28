import { existsSync, watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { hostname } from "node:os";
import WebSocket from "ws";
import {
  parseClaudeCodeJsonl,
  parseCodexJsonl,
  parseGenericTranscript,
  redactPayload,
  redactSecrets,
  type ParsedSessionTranscript,
} from "@closedcrawl/shared";
import {
  apiRequest,
  loadCollectState,
  saveCollectState,
  type CliConfig,
  type CollectState,
} from "./config.js";
import {
  getHarnessPaths,
  walkTranscriptFiles,
  type SupportedHarness,
} from "./harnesses.js";

export function parseFileForHarness(
  harness: SupportedHarness,
  raw: string,
  filePath: string
): ParsedSessionTranscript {
  if (harness === "claude-code") {
    return parseClaudeCodeJsonl(raw, { filePath });
  }
  if (harness === "codex") {
    return parseCodexJsonl(raw, { filePath });
  }
  return parseGenericTranscript(raw, { agentType: harness, filePath });
}

export async function syncTranscriptFile(params: {
  filePath: string;
  harness: SupportedHarness;
  config: CliConfig;
  state: CollectState;
  complete?: boolean;
  dryRun?: boolean;
}): Promise<{ uploaded: number; skipped: boolean; externalId: string; sessionId?: string }> {
  const st = await stat(params.filePath);
  const prevReceipt = params.state.receipts[params.filePath];
  if (prevReceipt && prevReceipt.mtimeMs === st.mtimeMs && !params.complete) {
    return { uploaded: 0, skipped: true, externalId: prevReceipt.externalId, sessionId: prevReceipt.sessionId };
  }

  const raw = await readFile(params.filePath, "utf8");
  const parsed = parseFileForHarness(params.harness, raw, params.filePath);
  if (parsed.events.length === 0) {
    return { uploaded: 0, skipped: true, externalId: parsed.externalId };
  }

  const lastSeq = prevReceipt?.lastSyncedSeq ?? -1;
  const deltaEvents = parsed.events.filter((e) => e.seq > lastSeq).map((e) => ({
    ...e,
    contentText: redactSecrets(e.contentText).text,
    payloadJson: e.payloadJson ? redactPayload(e.payloadJson) : undefined,
  }));

  if (deltaEvents.length === 0 && !params.complete) {
    params.state.receipts[params.filePath] = {
      ...prevReceipt!,
      mtimeMs: st.mtimeMs,
    };
    return { uploaded: 0, skipped: true, externalId: parsed.externalId, sessionId: prevReceipt?.sessionId };
  }

  if (params.dryRun) {
    return { uploaded: deltaEvents.length, skipped: false, externalId: parsed.externalId };
  }

  // Batch upload in chunks of 250 events
  let sessionId = prevReceipt?.sessionId;
  const redactedRaw = prevReceipt ? undefined : redactSecrets(raw).text;

  for (let i = 0; i < Math.max(1, deltaEvents.length); i += 250) {
    const slice = deltaEvents.slice(i, i + 250);
    const isLast = i + 250 >= deltaEvents.length;
    const res = await apiRequest<{ skipped?: boolean; sessionId?: string }>(
      params.config,
      "/api/ingest/batch",
      {
        method: "POST",
        body: JSON.stringify({
          session: {
            externalId: parsed.externalId,
            agentType: parsed.agentType,
            title: parsed.title,
            repoName: parsed.repoName,
            branch: parsed.branch,
            cwd: parsed.cwd,
            machineName: params.config.machineName || hostname(),
            status: params.complete && isLast ? "completed" : "live",
            startedAt: parsed.startedAt,
          },
          events: slice,
          rawTranscript: i === 0 ? redactedRaw : undefined,
          complete: Boolean(params.complete && isLast),
        }),
      }
    );
    if (res.skipped) {
      return { uploaded: 0, skipped: true, externalId: parsed.externalId };
    }
    if (res.sessionId) sessionId = res.sessionId;
  }

  const maxSeq = parsed.events[parsed.events.length - 1]!.seq;
  params.state.receipts[params.filePath] = {
    filePath: params.filePath,
    harness: params.harness,
    externalId: parsed.externalId,
    sessionId,
    lastSyncedSeq: maxSeq,
    lastSyncedAt: new Date().toISOString(),
    mtimeMs: st.mtimeMs,
  };

  return { uploaded: deltaEvents.length, skipped: false, externalId: parsed.externalId, sessionId };
}

export async function runBackfill(
  config: CliConfig,
  harnesses: SupportedHarness[],
  options: { sinceHours?: number; dryRun?: boolean } = {}
): Promise<{ filesScanned: number; eventsUploaded: number; sessionsSynced: number }> {
  const state = await loadCollectState();
  let filesScanned = 0;
  let eventsUploaded = 0;
  let sessionsSynced = 0;

  for (const harness of harnesses) {
    const paths = getHarnessPaths(harness);
    const roots = [...paths.transcriptRoots, ...(config.watchDirs ?? [])];
    const files = await walkTranscriptFiles(roots, options.sinceHours);
    for (const file of files) {
      filesScanned += 1;
      try {
        const res = await syncTranscriptFile({
          filePath: file,
          harness,
          config,
          state,
          complete: true,
          dryRun: options.dryRun,
        });
        if (!res.skipped && res.uploaded > 0) {
          eventsUploaded += res.uploaded;
          sessionsSynced += 1;
        }
      } catch (err) {
        console.error(`[closedcrawl] Failed syncing ${file}:`, (err as Error).message);
      }
    }
  }

  if (!options.dryRun) {
    await saveCollectState(state);
  }
  return { filesScanned, eventsUploaded, sessionsSynced };
}

export async function runLiveWatcher(
  config: CliConfig,
  harnesses: SupportedHarness[]
): Promise<void> {
  const state = await loadCollectState();
  const rootMap: Array<{ dir: string; harness: SupportedHarness }> = [];

  for (const harness of harnesses) {
    const paths = getHarnessPaths(harness);
    for (const dir of paths.transcriptRoots) {
      if (existsSync(dir)) rootMap.push({ dir, harness });
    }
  }
  for (const extra of config.watchDirs ?? []) {
    if (existsSync(extra)) rootMap.push({ dir: extra, harness: "antigravity" });
  }

  // Subscribe to WebSocket for live teammate steering comments
  const wsUrl = `${config.serverUrl.replace(/^http/i, "ws")}/ws?token=${encodeURIComponent(config.token)}`;
  const connectWs = () => {
    const ws = new WebSocket(wsUrl);
    ws.on("open", () => {
      console.log("[closedcrawl] Connected to live multiplayer WebSocket stream.");
    });
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString()) as {
          type?: string;
          sessionId?: string;
          payload?: { is_steering?: boolean; author_name?: string; body_markdown?: string };
        };
        if (msg.type === "session.comment" && msg.payload?.is_steering) {
          console.log(
            `\n[STEERING from ${msg.payload.author_name || "teammate"} on session ${msg.sessionId}]: ${msg.payload.body_markdown}\n`
          );
        }
      } catch {
        // ignore
      }
    });
    ws.on("close", () => {
      setTimeout(connectWs, 5000);
    });
    ws.on("error", () => {});
  };
  connectWs();

  const scanOnce = async () => {
    let changed = false;
    for (const { dir, harness } of rootMap) {
      const files = await walkTranscriptFiles([dir], 24);
      for (const file of files) {
        try {
          const res = await syncTranscriptFile({
            filePath: file,
            harness,
            config,
            state,
            complete: false,
          });
          if (!res.skipped && res.uploaded > 0) {
            changed = true;
            console.log(
              `[closedcrawl] Synced +${res.uploaded} events (${harness}: ${res.externalId})`
            );
          }
        } catch (err) {
          console.error(`[closedcrawl] Sync error for ${file}:`, (err as Error).message);
        }
      }
    }
    if (changed) {
      await saveCollectState(state);
    }
  };

  for (const { dir } of rootMap) {
    try {
      watch(dir, { recursive: true }, () => {
        void scanOnce();
      });
    } catch {
      // recursive fs.watch fallback relies on interval polling below
    }
  }

  console.log(
    `[closedcrawl] Watching ${rootMap.length} agent transcript root(s). Press Ctrl+C to stop.`
  );
  await scanOnce();
  setInterval(() => {
    void scanOnce();
  }, 3000);

  await new Promise(() => {});
}

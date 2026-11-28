import { basename } from "node:path";
import type { AgentType, IngestEventInput, ParsedSessionTranscript } from "./types.js";

function deriveRepoName(cwd?: string): string | undefined {
  if (!cwd) return undefined;
  const cleaned = cwd.replace(/[\\/]+$/, "");
  const name = basename(cleaned);
  return name || undefined;
}

function summarizeTitle(events: IngestEventInput[], fallback: string): string {
  const firstUser = events.find((e) => e.role === "user" && e.contentText.trim().length > 0);
  if (!firstUser) return fallback;
  const oneLine = firstUser.contentText.replace(/\s+/g, " ").trim();
  return oneLine.length > 120 ? `${oneLine.slice(0, 117)}...` : oneLine;
}

/**
 * Parses Claude Code JSONL transcripts (~/.claude/projects/<project>/<session>.jsonl).
 */
export function parseClaudeCodeJsonl(
  raw: string,
  meta?: { cwd?: string; filePath?: string; externalId?: string }
): ParsedSessionTranscript {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const events: IngestEventInput[] = [];
  let externalId = meta?.externalId || (meta?.filePath ? basename(meta.filePath, ".jsonl") : "claude-session");
  let cwd = meta?.cwd;
  let branch: string | undefined;
  let startedAt: string | undefined;
  let explicitTitle: string | undefined;
  let seq = 0;

  for (const line of lines) {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof record.sessionId === "string" && record.sessionId) {
      externalId = record.sessionId;
    }
    if (typeof record.cwd === "string" && !cwd) {
      cwd = record.cwd;
    }
    if (typeof record.gitBranch === "string" && !branch) {
      branch = record.gitBranch;
    }
    const ts = typeof record.timestamp === "string" ? record.timestamp : undefined;
    if (ts && !startedAt) startedAt = ts;

    if (record.type === "summary" && typeof record.summary === "string") {
      explicitTitle = record.summary.trim();
      continue;
    }

    const msg = record.message as Record<string, unknown> | undefined;
    if (!msg) continue;

    const usage = (msg.usage ?? {}) as Record<string, unknown>;
    const inputTokens = Number(usage.input_tokens ?? 0) || 0;
    const outputTokens = Number(usage.output_tokens ?? 0) || 0;
    const content = msg.content;

    if (typeof content === "string") {
      const role = record.type === "user" || msg.role === "user" ? "user" : "assistant";
      events.push({
        seq: seq++,
        role,
        eventType: "message",
        authorName: role === "user" ? "Developer" : "Claude Code",
        contentText: content,
        inputTokens,
        outputTokens,
        createdAt: ts,
      });
      continue;
    }

    if (Array.isArray(content)) {
      let tokenApplied = false;
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        const bIn = !tokenApplied ? inputTokens : 0;
        const bOut = !tokenApplied ? outputTokens : 0;
        tokenApplied = true;

        if (b.type === "text" && typeof b.text === "string") {
          const role = msg.role === "user" ? "user" : "assistant";
          events.push({
            seq: seq++,
            role,
            eventType: "message",
            authorName: role === "user" ? "Developer" : "Claude Code",
            contentText: b.text,
            inputTokens: bIn,
            outputTokens: bOut,
            createdAt: ts,
          });
        } else if (b.type === "thinking" && typeof b.thinking === "string") {
          events.push({
            seq: seq++,
            role: "assistant",
            eventType: "message",
            authorName: "Claude Code (thinking)",
            contentText: b.thinking,
            payloadJson: { thinking: true },
            inputTokens: bIn,
            outputTokens: bOut,
            createdAt: ts,
          });
        } else if (b.type === "tool_use") {
          const toolName = typeof b.name === "string" ? b.name : "tool";
          const inputObj = (b.input ?? {}) as Record<string, unknown>;
          const eventType =
            /bash|shell|exec|terminal/i.test(toolName)
              ? "command"
              : /edit|write|patch|multi_edit/i.test(toolName)
              ? "file_edit"
              : "tool_call";
          events.push({
            seq: seq++,
            role: "tool_use",
            eventType,
            authorName: "Claude Code",
            toolName,
            contentText: `${toolName}: ${JSON.stringify(inputObj)}`,
            payloadJson: { id: b.id, input: inputObj },
            inputTokens: bIn,
            outputTokens: bOut,
            createdAt: ts,
          });
        } else if (b.type === "tool_result") {
          const outText =
            typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
          const isErr = Boolean(b.is_error);
          events.push({
            seq: seq++,
            role: "tool_result",
            eventType: isErr ? "error" : "tool_result",
            authorName: "Tool Output",
            contentText: outText,
            payloadJson: { toolUseId: b.tool_use_id, isError: isErr },
            inputTokens: bIn,
            outputTokens: bOut,
            createdAt: ts,
          });
        }
      }
    }
  }

  return {
    externalId,
    agentType: "claude-code",
    title: explicitTitle || summarizeTitle(events, `Claude Code (${deriveRepoName(cwd) || externalId})`),
    repoName: deriveRepoName(cwd),
    branch,
    cwd,
    startedAt,
    events,
  };
}

/**
 * Parses Codex CLI JSONL transcripts (~/.codex/sessions/.../*.jsonl).
 */
export function parseCodexJsonl(
  raw: string,
  meta?: { cwd?: string; filePath?: string; externalId?: string }
): ParsedSessionTranscript {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const events: IngestEventInput[] = [];
  let externalId = meta?.externalId || (meta?.filePath ? basename(meta.filePath, ".jsonl") : "codex-session");
  let cwd = meta?.cwd;
  let branch: string | undefined;
  let startedAt: string | undefined;
  let seq = 0;

  for (const line of lines) {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const ts = typeof record.timestamp === "string" ? record.timestamp : undefined;
    if (ts && !startedAt) startedAt = ts;

    const payload = (record.payload ?? record) as Record<string, unknown>;

    if (record.type === "session_meta") {
      if (typeof payload.id === "string") externalId = payload.id;
      if (typeof payload.cwd === "string" && !cwd) cwd = payload.cwd;
      const git = payload.git as Record<string, unknown> | undefined;
      if (git && typeof git.branch === "string") branch = git.branch;
      continue;
    }

    if (record.type === "event_msg") {
      if (payload.type === "user_message" && typeof payload.message === "string") {
        events.push({
          seq: seq++,
          role: "user",
          eventType: "message",
          authorName: "Developer",
          contentText: payload.message,
          inputTokens: 0,
          outputTokens: 0,
          createdAt: ts,
        });
      } else if (payload.type === "agent_message" && typeof payload.message === "string") {
        events.push({
          seq: seq++,
          role: "assistant",
          eventType: "message",
          authorName: "Codex",
          contentText: payload.message,
          inputTokens: 0,
          outputTokens: 0,
          createdAt: ts,
        });
      } else if (payload.type === "token_count" && payload.info && typeof payload.info === "object") {
        const info = payload.info as Record<string, unknown>;
        const last = (info.last_token_usage ?? {}) as Record<string, unknown>;
        const lastEvt = events[events.length - 1];
        if (lastEvt) {
          lastEvt.inputTokens += Number(last.input_tokens ?? 0) || 0;
          lastEvt.outputTokens += Number(last.output_tokens ?? 0) || 0;
        }
      }
      continue;
    }

    if (record.type === "response_item") {
      if (payload.type === "function_call") {
        const toolName = typeof payload.name === "string" ? payload.name : "shell";
        events.push({
          seq: seq++,
          role: "tool_use",
          eventType: /shell|exec/i.test(toolName) ? "command" : "tool_call",
          authorName: "Codex",
          toolName,
          contentText: `${toolName}: ${String(payload.arguments ?? "")}`,
          payloadJson: { callId: payload.call_id, arguments: payload.arguments },
          inputTokens: 0,
          outputTokens: 0,
          createdAt: ts,
        });
      } else if (payload.type === "function_call_output") {
        events.push({
          seq: seq++,
          role: "tool_result",
          eventType: "tool_result",
          authorName: "Tool Output",
          contentText: String(payload.output ?? ""),
          payloadJson: { callId: payload.call_id },
          inputTokens: 0,
          outputTokens: 0,
          createdAt: ts,
        });
      } else if (payload.type === "message" && Array.isArray(payload.content)) {
        const role = payload.role === "user" ? "user" : "assistant";
        const text = (payload.content as Array<Record<string, unknown>>)
          .map((c) => (typeof c.text === "string" ? c.text : ""))
          .filter(Boolean)
          .join("\n");
        if (text) {
          events.push({
            seq: seq++,
            role,
            eventType: "message",
            authorName: role === "user" ? "Developer" : "Codex",
            contentText: text,
            inputTokens: 0,
            outputTokens: 0,
            createdAt: ts,
          });
        }
      }
    }
  }

  return {
    externalId,
    agentType: "codex",
    title: summarizeTitle(events, `Codex (${deriveRepoName(cwd) || externalId})`),
    repoName: deriveRepoName(cwd),
    branch,
    cwd,
    startedAt,
    events,
  };
}

/**
 * Fallback parser for Cursor/Antigravity/generic Markdown or JSON transcripts.
 */
export function parseGenericTranscript(
  raw: string,
  meta?: { agentType?: AgentType; title?: string; cwd?: string; filePath?: string; externalId?: string }
): ParsedSessionTranscript {
  const agentType = meta?.agentType ?? "custom";
  const externalId =
    meta?.externalId || (meta?.filePath ? basename(meta.filePath).replace(/\.[^.]+$/, "") : `${agentType}-${Date.now()}`);

  const trimmed = raw.trim();
  const events: IngestEventInput[] = [];

  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed) as Array<Record<string, unknown>>;
      arr.forEach((item, idx) => {
        const roleRaw = String(item.role ?? "assistant");
        const role =
          roleRaw === "user" || roleRaw === "assistant" || roleRaw === "tool_use" || roleRaw === "tool_result" || roleRaw === "system"
            ? roleRaw
            : "assistant";
        events.push({
          seq: idx,
          role,
          eventType: "message",
          authorName: typeof item.authorName === "string" ? item.authorName : role === "user" ? "Developer" : agentType,
          contentText: typeof item.content === "string" ? item.content : JSON.stringify(item),
          inputTokens: Number(item.inputTokens ?? 0) || 0,
          outputTokens: Number(item.outputTokens ?? 0) || 0,
        });
      });
    } catch {
      // fall through to line/markdown parsing
    }
  }

  if (events.length === 0) {
    // Split on Markdown headings or User:/Assistant: markers
    const sections = trimmed.split(/(?=^(?:#{1,3}\s+(?:User|Assistant|System|Tool)|(?:User|Assistant):))/im);
    let seq = 0;
    for (const sec of sections) {
      const clean = sec.trim();
      if (!clean) continue;
      const isUser = /^(?:#{1,3}\s+User|User:)/i.test(clean);
      const isTool = /^(?:#{1,3}\s+Tool|Tool:)/i.test(clean);
      const body = clean.replace(/^(?:#{1,3}\s+(?:User|Assistant|System|Tool)|(?:User|Assistant|Tool):)\s*/i, "");
      events.push({
        seq: seq++,
        role: isUser ? "user" : isTool ? "tool_result" : "assistant",
        eventType: isTool ? "tool_result" : "message",
        authorName: isUser ? "Developer" : agentType,
        contentText: body || clean,
        inputTokens: 0,
        outputTokens: 0,
      });
    }
  }

  return {
    externalId,
    agentType,
    title: meta?.title || summarizeTitle(events, `${agentType} session`),
    repoName: deriveRepoName(meta?.cwd),
    cwd: meta?.cwd,
    events,
  };
}

export function chunkEventsForSearch(
  events: IngestEventInput[],
  maxChars = 1400
): Array<{ startSeq: number; endSeq: number; chunkText: string }> {
  const chunks: Array<{ startSeq: number; endSeq: number; chunkText: string }> = [];
  let buf = "";
  let startSeq = -1;
  let endSeq = -1;

  for (const evt of events) {
    const content = evt.contentText?.trim();
    if (!content) continue;
    const prefix = evt.toolName ? `[${evt.role}:${evt.toolName}]` : `[${evt.role}]`;
    const piece = `${prefix} ${content}`;

    if (startSeq === -1) {
      startSeq = evt.seq;
      endSeq = evt.seq;
      buf = piece;
    } else if (buf.length + piece.length + 1 > maxChars) {
      chunks.push({ startSeq, endSeq, chunkText: buf });
      startSeq = evt.seq;
      endSeq = evt.seq;
      buf = piece;
    } else {
      buf += `\n${piece}`;
      endSeq = evt.seq;
    }
  }

  if (startSeq !== -1 && buf.length > 0) {
    chunks.push({ startSeq, endSeq, chunkText: buf });
  }

  return chunks;
}

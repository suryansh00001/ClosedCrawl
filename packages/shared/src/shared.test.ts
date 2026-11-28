import { describe, expect, it } from "vitest";
import {
  chunkEventsForSearch,
  extractMentions,
  isPathExcluded,
  parseClaudeCodeJsonl,
  parseCodexJsonl,
  redactPayload,
  redactSecrets,
} from "./index.js";

describe("@closedcrawl/shared", () => {
  it("redacts API keys, tokens, private keys, and DB credentials", () => {
    const raw = [
      "OPENAI_API_KEY=sk-proj-abc12345678901234567890",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "DATABASE_URL=postgresql://admin:supersecretpass@db.internal:5432/prod",
      "ghp_1234567890abcdef1234567890abcdef1234",
      "cc_pat_testtoken1234567890",
    ].join("\n");

    const { text, redactedCount } = redactSecrets(raw);
    expect(redactedCount).toBeGreaterThanOrEqual(5);
    expect(text).not.toContain("abc12345678901234567890");
    expect(text).not.toContain("supersecretpass");
    expect(text).not.toContain("ghp_1234567890");
    expect(text).not.toContain("cc_pat_testtoken");
  });

  it("recursively redacts sensitive object fields", () => {
    const out = redactPayload({
      token: "my-raw-secret",
      nested: { command: "curl -H 'Authorization: Bearer secret1234567890abcdef' https://api.test" },
    });
    expect(out.token).toBe("[REDACTED_FIELD]");
    expect(out.nested.command).toContain("[REDACTED_BEARER_TOKEN]");
  });

  it("matches excluded paths and repo patterns", () => {
    expect(isPathExcluded("/home/dev/private-vault", "private-vault", ["**/private-*"])).toBe(true);
    expect(isPathExcluded("/home/dev/closedcrawl", "closedcrawl", ["**/private-*"])).toBe(false);
  });

  it("parses Claude Code JSONL transcript including tool calls and token usage", () => {
    const jsonl = [
      JSON.stringify({
        type: "user",
        sessionId: "cc-123",
        cwd: "/work/my-app",
        gitBranch: "feat/auth",
        timestamp: "2026-11-28T10:00:00.000Z",
        message: { role: "user", content: "Fix the login redirect loop" },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "cc-123",
        timestamp: "2026-11-28T10:00:05.000Z",
        message: {
          role: "assistant",
          usage: { input_tokens: 450, output_tokens: 120 },
          content: [
            { type: "text", text: "Let me inspect the auth middleware." },
            { type: "tool_use", id: "t1", name: "Bash", input: { command: "git status" } },
          ],
        },
      }),
    ].join("\n");

    const parsed = parseClaudeCodeJsonl(jsonl);
    expect(parsed.externalId).toBe("cc-123");
    expect(parsed.repoName).toBe("my-app");
    expect(parsed.branch).toBe("feat/auth");
    expect(parsed.events).toHaveLength(3);
    expect(parsed.events[1]?.inputTokens).toBe(450);
    expect(parsed.events[2]?.eventType).toBe("command");
  });

  it("parses Codex CLI JSONL transcript", () => {
    const jsonl = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-11-28T11:00:00.000Z",
        payload: { id: "cx-99", cwd: "/work/api", git: { branch: "main" } },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-11-28T11:00:01.000Z",
        payload: { type: "user_message", message: "Run database migrations" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-11-28T11:00:02.000Z",
        payload: { type: "function_call", call_id: "c1", name: "shell", arguments: "{\"cmd\":\"pnpm db:migrate\"}" },
      }),
    ].join("\n");

    const parsed = parseCodexJsonl(jsonl);
    expect(parsed.externalId).toBe("cx-99");
    expect(parsed.branch).toBe("main");
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[1]?.eventType).toBe("command");
  });

  it("chunks events cleanly and extracts board @mentions", () => {
    const chunks = chunkEventsForSearch(
      [
        { seq: 0, role: "user", eventType: "message", contentText: "Hello", inputTokens: 0, outputTokens: 0 },
        { seq: 1, role: "assistant", eventType: "message", contentText: "World", inputTokens: 0, outputTokens: 0 },
      ],
      100
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.startSeq).toBe(0);
    expect(chunks[0]?.endSeq).toBe(1);

    const mentions = extractMentions("Hey @alice and @claude please inspect @session:550e8400-e29b-41d4-a716-446655440000");
    expect(mentions.handles).toContain("alice");
    expect(mentions.handles).toContain("claude");
    expect(mentions.sessionIds).toContain("550e8400-e29b-41d4-a716-446655440000");
  });
});

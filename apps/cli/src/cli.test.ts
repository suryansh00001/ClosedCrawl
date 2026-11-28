import { describe, expect, it } from "vitest";
import { mergeClaudeHooksConfig, mergeCodexTomlConfig, mergeJsonMcpConfig } from "./harnesses.js";

describe("@closedcrawl/cli harness config mergers", () => {
  it("merges JSON MCP server entry cleanly without erasing existing servers", () => {
    const existing = JSON.stringify({ mcpServers: { github: { command: "gh-mcp" } } });
    const out = JSON.parse(
      mergeJsonMcpConfig(existing, {
        serverUrl: "https://crawl.example.com/",
        token: "cc_pat_1234",
        mode: "http",
      })
    );
    expect(out.mcpServers.github.command).toBe("gh-mcp");
    expect(out.mcpServers.closedcrawl.url).toBe("https://crawl.example.com/mcp");
    expect(out.mcpServers.closedcrawl.headers.Authorization).toBe("Bearer cc_pat_1234");
  });

  it("merges Codex TOML config cleanly and replaces stale section idempotently", () => {
    const first = mergeCodexTomlConfig('model = "gpt-5"\n', {
      serverUrl: "http://localhost:3000",
      token: "cc_pat_one",
    });
    expect(first).toContain('model = "gpt-5"');
    expect(first).toContain("[mcp_servers.closedcrawl]");
    const second = mergeCodexTomlConfig(first, {
      serverUrl: "http://localhost:3000",
      token: "cc_pat_two",
    });
    expect(second).toContain("cc_pat_two");
    expect(second).not.toContain("cc_pat_one");
  });

  it("adds Claude hooks idempotently", () => {
    const once = mergeClaudeHooksConfig("{}");
    const twice = mergeClaudeHooksConfig(once);
    const parsed = JSON.parse(twice);
    expect(parsed.hooks.UserPromptSubmit).toHaveLength(1);
    expect(parsed.hooks.Stop).toHaveLength(1);
    expect(parsed.hooks.SessionEnd).toHaveLength(1);
  });
});

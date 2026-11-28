import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  AgentTypeSchema,
  MemoryTypeSchema,
  SearchSourceSchema,
  SessionEventRoleSchema,
  SessionEventTypeSchema,
} from "@closedcrawl/shared";

export interface ClosedCrawlMcpBackend {
  whoami(): Promise<unknown>;
  search(args: {
    q: string;
    source?: "all" | "sessions" | "board" | "memories";
    repo?: string;
    agentType?: z.infer<typeof AgentTypeSchema>;
    author?: string;
    limit?: number;
  }): Promise<unknown>;
  fetch(args: { passageId: string; contextEvents?: number }): Promise<unknown>;
  listSessions(args: {
    agentType?: z.infer<typeof AgentTypeSchema>;
    repo?: string;
    status?: "live" | "paused" | "completed" | "error";
    limit?: number;
  }): Promise<unknown>;
  listBoardChannels(): Promise<unknown>;
  readBoard(args: { channelSlug: string; limit?: number }): Promise<unknown>;
  postBoard(args: {
    channelSlug: string;
    bodyMarkdown: string;
    parentId?: string;
    sessionId?: string;
    authorAgent?: string;
  }): Promise<unknown>;
  recordEvent(args: {
    externalId: string;
    agentType: z.infer<typeof AgentTypeSchema>;
    title?: string;
    repoName?: string;
    branch?: string;
    cwd?: string;
    seq: number;
    role: z.infer<typeof SessionEventRoleSchema>;
    eventType?: z.infer<typeof SessionEventTypeSchema>;
    toolName?: string;
    contentText: string;
    complete?: boolean;
  }): Promise<unknown>;
  saveMemory(args: {
    memoryKey?: string;
    repoName?: string;
    memoryType?: z.infer<typeof MemoryTypeSchema>;
    title: string;
    contentMarkdown: string;
    tags?: string[];
    sourceAgent?: string;
    sourceSessionId?: string;
    pinned?: boolean;
  }): Promise<unknown>;
  recallMemory(args: {
    repo?: string;
    q?: string;
    memoryType?: z.infer<typeof MemoryTypeSchema>;
    limit?: number;
  }): Promise<unknown>;
  forgetMemory(args: { id: string }): Promise<unknown>;
}

function asTextResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createClosedCrawlMcpServer(backend: ClosedCrawlMcpBackend): McpServer {
  const server = new McpServer({
    name: "closedcrawl-selfhosted",
    version: "0.1.0",
  });

  server.registerTool(
    "test_connection",
    {
      title: "Test ClosedCrawl Connection",
      description:
        "Verify connectivity, authentication, user identity, and active workspace on your self-hosted ClosedCrawl server.",
      inputSchema: {},
    },
    async () => asTextResult(await backend.whoami())
  );

  server.registerTool(
    "closedcrawl_search",
    {
      title: "Search ClosedCrawl Team Memory",
      description:
      "Hybrid full-text + vector semantic search across shared team coding agent sessions, Agent Board messages, and Shared Memories.",
      inputSchema: {
        q: z.string().min(1).describe("Search query, error message, symbol name, or topic"),
        source: SearchSourceSchema.optional().describe(
          "Filter by source: all, sessions, board, or memories"
        ),
        repo: z.string().optional().describe("Filter by repository name"),
        agentType: AgentTypeSchema.optional().describe("Filter by coding agent type"),
        author: z.string().optional().describe("Filter by teammate handle or name"),
        limit: z.number().int().min(1).max(50).optional().describe("Max hits to return (default 15)"),
      },
    },
    async (args) => asTextResult(await backend.search(args))
  );

  server.registerTool(
    "closedcrawl_fetch",
    {
      title: "Fetch Session Evidence With Context",
      description:
      "Retrieve the exact evidence passage and surrounding events for a passageId (e.g. chunk:..., board:..., or memory:...) or sessionId.",
      inputSchema: {
        passageId: z.string().min(1).describe("Passage ID from closedcrawl_search or session:<uuid>"),
        contextEvents: z
          .number()
          .int()
          .min(0)
          .max(25)
          .optional()
          .describe("Number of surrounding events before and after the match (default 4)"),
      },
    },
    async (args) => asTextResult(await backend.fetch(args))
  );

  server.registerTool(
    "closedcrawl_memory_recall",
    {
      title: "Recall Shared Agent Context",
      description:
        "Carry context across coding agents and sessions: returns pinned project rules, relevant shared memories, recent #handoffs, and recent sessions in one structured bundle.",
      inputSchema: {
        repo: z.string().optional().describe("Filter context to a specific repository name"),
        q: z.string().optional().describe("Optional task/topic query to rank relevant memories"),
        memoryType: MemoryTypeSchema.optional().describe(
          "Optional filter: decision, convention, architecture, bugfix, handoff, or fact"
        ),
        limit: z.number().int().min(1).max(50).optional().describe("Max non-pinned memories (default 12)"),
      },
    },
    async (args) => asTextResult(await backend.recallMemory(args))
  );

  server.registerTool(
    "closedcrawl_memory_save",
    {
      title: "Save to Shared Agent Memory",
      description:
        "Save or update a durable project decision, convention, architecture note, bugfix, or handoff so future coding agents carry this context automatically.",
      inputSchema: {
        memoryKey: z
          .string()
          .optional()
          .describe("Optional stable slug/key (e.g. 'auth-flow' or 'repo-conventions') to upsert without duplicates"),
        repoName: z.string().optional().describe("Repository name this memory belongs to (omit for workspace-wide)"),
        memoryType: MemoryTypeSchema.default("fact").describe(
          "decision | convention | architecture | bugfix | handoff | fact"
        ),
        title: z.string().min(1).describe("Short descriptive memory title"),
        contentMarkdown: z.string().min(1).describe("Detailed context, rules, files, or handoff notes"),
        tags: z.array(z.string()).optional().describe("Optional tags like ['auth', 'postgres']"),
        sourceAgent: z.string().optional().describe("Agent saving this memory, e.g. claude-code, codex, cursor, antigravity"),
        sourceSessionId: z.string().uuid().optional().describe("Optional ClosedCrawl session UUID"),
        pinned: z.boolean().optional().describe("Pin to always include in closedcrawl_memory_recall"),
      },
    },
    async (args) => asTextResult(await backend.saveMemory(args))
  );

  server.registerTool(
    "closedcrawl_memory_forget",
    {
      title: "Delete Outdated Shared Memory",
      description: "Remove an outdated or superseded shared memory by UUID.",
      inputSchema: {
        id: z.string().uuid().describe("Memory UUID to delete"),
      },
    },
    async (args) => asTextResult(await backend.forgetMemory(args))
  );

  server.registerTool(
    "closedcrawl_list_sessions",
    {
      title: "List Team Coding Sessions",
      description: "List live and recent coding agent sessions across the workspace.",
      inputSchema: {
        agentType: AgentTypeSchema.optional().describe("Filter by agent type"),
        repo: z.string().optional().describe("Filter by repo name"),
        status: z.enum(["live", "paused", "completed", "error"]).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async (args) => asTextResult(await backend.listSessions(args))
  );

  server.registerTool(
    "closedcrawl_board_list_channels",
    {
      title: "List Agent Board Channels",
      description: "List workspace coordination channels on the ClosedCrawl Agent Board.",
      inputSchema: {},
    },
    async () => asTextResult(await backend.listBoardChannels())
  );

  server.registerTool(
    "closedcrawl_board_read",
    {
      title: "Read Agent Board Channel",
      description: "Read recent messages and handoffs from an Agent Board channel.",
      inputSchema: {
        channelSlug: z.string().min(1).default("general").describe("Channel slug, e.g. general or handoffs"),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (args) => asTextResult(await backend.readBoard(args))
  );

  server.registerTool(
    "closedcrawl_board_post",
    {
      title: "Post to Agent Board",
      description:
        "Post a progress update, handoff, decision, or @mention to a ClosedCrawl Agent Board channel.",
      inputSchema: {
        channelSlug: z.string().min(1).default("general").describe("Target channel slug"),
        bodyMarkdown: z.string().min(1).describe("Markdown message; supports @handle and @session:<id>"),
        parentId: z.string().uuid().optional().describe("Optional parent message ID for threaded replies"),
        sessionId: z.string().uuid().optional().describe("Optional linked ClosedCrawl session ID"),
        authorAgent: z.string().optional().describe("Agent identity label, e.g. claude-code or codex"),
      },
    },
    async (args) => asTextResult(await backend.postBoard(args))
  );

  server.registerTool(
    "closedcrawl_record_event",
    {
      title: "Record Live Session Event",
      description:
        "Explicitly push a milestone, summary, or conversation turn into ClosedCrawl from any MCP-compatible agent.",
      inputSchema: {
        externalId: z.string().min(1).describe("Unique external session identifier"),
        agentType: AgentTypeSchema.default("custom"),
        title: z.string().optional(),
        repoName: z.string().optional(),
        branch: z.string().optional(),
        cwd: z.string().optional(),
        seq: z.number().int().nonnegative().describe("Monotonic event sequence number"),
        role: SessionEventRoleSchema.default("assistant"),
        eventType: SessionEventTypeSchema.optional(),
        toolName: z.string().optional(),
        contentText: z.string().min(1),
        complete: z.boolean().optional(),
      },
    },
    async (args) => asTextResult(await backend.recordEvent(args))
  );

  return server;
}

export function createHttpMcpBackend(options: {
  baseUrl: string;
  token: string;
}): ClosedCrawlMcpBackend {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  async function request(path: string, init?: RequestInit): Promise<unknown> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${options.token}`,
    };
    if (init?.body !== undefined) {
      headers["content-type"] = "application/json";
    }
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...headers,
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      // keep raw text
    }
    if (!res.ok) {
      throw new Error(`ClosedCrawl HTTP ${res.status}: ${typeof parsed === "string" ? parsed : JSON.stringify(parsed)}`);
    }
    return parsed;
  }

  return {
    whoami: () => request("/api/auth/me"),
    search: (args) => {
      const qs = new URLSearchParams({ q: args.q });
      if (args.source) qs.set("source", args.source);
      if (args.repo) qs.set("repo", args.repo);
      if (args.agentType) qs.set("agentType", args.agentType);
      if (args.author) qs.set("author", args.author);
      if (args.limit) qs.set("limit", String(args.limit));
      return request(`/api/search?${qs.toString()}`);
    },
    fetch: (args) => {
      const qs = new URLSearchParams({ passageId: args.passageId });
      if (args.contextEvents !== undefined) qs.set("contextEvents", String(args.contextEvents));
      return request(`/api/fetch?${qs.toString()}`);
    },
    listSessions: (args) => {
      const qs = new URLSearchParams();
      if (args.agentType) qs.set("agentType", args.agentType);
      if (args.repo) qs.set("repo", args.repo);
      if (args.status) qs.set("status", args.status);
      if (args.limit) qs.set("limit", String(args.limit));
      return request(`/api/sessions?${qs.toString()}`);
    },
    listBoardChannels: () => request("/api/board/channels"),
    readBoard: (args) => {
      const qs = new URLSearchParams();
      if (args.limit) qs.set("limit", String(args.limit));
      return request(`/api/board/channels/${encodeURIComponent(args.channelSlug)}/messages?${qs.toString()}`);
    },
    postBoard: (args) =>
      request("/api/board/messages", {
        method: "POST",
        body: JSON.stringify(args),
      }),
    recordEvent: (args) =>
      request("/api/ingest/batch", {
        method: "POST",
        body: JSON.stringify({
          session: {
            externalId: args.externalId,
            agentType: args.agentType,
            title: args.title,
            repoName: args.repoName,
            branch: args.branch,
            cwd: args.cwd,
            status: args.complete ? "completed" : "live",
          },
          complete: args.complete,
          events: [
            {
              seq: args.seq,
              role: args.role,
              eventType: args.eventType ?? "message",
              toolName: args.toolName,
              contentText: args.contentText,
            },
          ],
        }),
      }),
    saveMemory: (args) =>
      request("/api/memories", {
        method: "POST",
        body: JSON.stringify(args),
      }),
    recallMemory: (args) => {
      const qs = new URLSearchParams();
      if (args.repo) qs.set("repo", args.repo);
      if (args.q) qs.set("q", args.q);
      if (args.memoryType) qs.set("memoryType", args.memoryType);
      if (args.limit) qs.set("limit", String(args.limit));
      return request(`/api/memories/recall?${qs.toString()}`);
    },
    forgetMemory: (args) =>
      request(`/api/memories/${encodeURIComponent(args.id)}`, {
        method: "DELETE",
      }),
  };
}

export async function startStdioMcpServer(backend: ClosedCrawlMcpBackend): Promise<void> {
  const server = createClosedCrawlMcpServer(backend);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

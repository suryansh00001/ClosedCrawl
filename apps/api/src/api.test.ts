import { describe, expect, it } from "vitest";
import { LocalDiskStorage } from "@closedcrawl/storage";
import type { AuthContext } from "@closedcrawl/db";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp, type ApiRepo } from "./app.js";

function createFakeRepo(): ApiRepo {
  const users = new Map<string, any>();
  const workspaces = new Map<string, any>();
  const members = new Map<string, Array<{ userId: string; role: any }>>();
  const tokens = new Map<string, any>();
  const sessions = new Map<string, any>();
  const channels = new Map<string, any>();
  const messages: any[] = [];
  const memories = new Map<string, any>();
  let idSeq = 1;
  const uuid = () => `00000000-0000-4000-8000-${String(idSeq++).padStart(12, "0")}`;

  return {
    async healthCheck() {
      return { ok: true, pgvector: true };
    },
    async countUsers() {
      return users.size;
    },
    async findUserByEmail(email) {
      return [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null;
    },
    async findUserById(id) {
      return users.get(id) ?? null;
    },
    async createUser(params) {
      const user = {
        id: uuid(),
        email: params.email,
        name: params.name,
        handle: params.handle,
        password_hash: params.passwordHash,
        avatar_color: params.avatarColor,
        created_at: new Date(),
      };
      users.set(user.id, user);
      return user;
    },
    async createWorkspaceWithOwner(params) {
      const ws = {
        id: uuid(),
        name: params.name,
        slug: params.slug,
        redact_secrets: true,
        excluded_paths: [],
        default_visibility: "team" as const,
        created_at: new Date(),
      };
      workspaces.set(ws.id, ws);
      members.set(ws.id, [{ userId: params.ownerId, role: "owner" }]);
      channels.set(`${ws.id}:general`, {
        id: uuid(),
        workspace_id: ws.id,
        slug: "general",
        name: "General",
        description: "Team updates",
      });
      return ws;
    },
    async listUserWorkspaces(userId) {
      const out: any[] = [];
      for (const [wsId, list] of members.entries()) {
        const m = list.find((x) => x.userId === userId);
        if (m) out.push({ ...workspaces.get(wsId), role: m.role });
      }
      return out;
    },
    async getAuthContext(userId, workspaceId): Promise<AuthContext | null> {
      const user = users.get(userId);
      if (!user) return null;
      for (const [wsId, list] of members.entries()) {
        if (workspaceId && wsId !== workspaceId) continue;
        const m = list.find((x) => x.userId === userId);
        const ws = workspaces.get(wsId);
        if (m && ws) {
          return {
            userId: user.id,
            email: user.email,
            name: user.name,
            handle: user.handle,
            avatarColor: user.avatar_color,
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspaceSlug: ws.slug,
            role: m.role,
          };
        }
      }
      return null;
    },
    async getWorkspaceById(id) {
      return workspaces.get(id) ?? null;
    },
    async updateWorkspaceSettings(id, patch) {
      const ws = workspaces.get(id);
      Object.assign(ws, {
        name: patch.name ?? ws.name,
        redact_secrets: patch.redactSecrets ?? ws.redact_secrets,
        excluded_paths: patch.excludedPaths ?? ws.excluded_paths,
        default_visibility: patch.defaultVisibility ?? ws.default_visibility,
      });
      return ws;
    },
    async listMembers(wsId) {
      return (members.get(wsId) ?? []).map((m) => ({ ...users.get(m.userId), user_id: m.userId, role: m.role }));
    },
    async updateMemberRole() {},
    async createInvite(params) {
      return { id: uuid(), ...params };
    },
    async listInvites() {
      return [];
    },
    async getInviteByToken() {
      return null;
    },
    async acceptInvite() {
      throw new Error("not implemented");
    },
    async createApiToken(params) {
      const rec = { id: uuid(), ...params, created_at: new Date() };
      tokens.set(params.tokenHash, rec);
      return rec;
    },
    async listApiTokens() {
      return [...tokens.values()];
    },
    async revokeApiToken() {},
    async authenticateApiToken(tokenHash) {
      const rec = tokens.get(tokenHash);
      if (!rec) return null;
      return this.getAuthContext(rec.userId, rec.workspaceId);
    },
    async ingestSessionBatch(params) {
      const key = `${params.workspaceId}:${params.input.session.externalId}`;
      let sess = sessions.get(key);
      if (!sess) {
        sess = {
          id: uuid(),
          workspace_id: params.workspaceId,
          user_id: params.userId,
          external_id: params.input.session.externalId,
          agent_type: params.input.session.agentType,
          title: params.input.session.title || "Test session",
          repo_name: params.input.session.repoName || null,
          branch: params.input.session.branch || null,
          status: params.input.complete ? "completed" : "live",
          visibility: "team",
          share_slug: null,
          events: [],
          comments: [],
        };
        sessions.set(key, sess);
      }
      for (const evt of params.input.events) {
        sess.events.push({ id: uuid(), ...evt, content_text: evt.contentText });
      }
      return { skipped: false as const, sessionId: sess.id, insertedCount: params.input.events.length, session: sess };
    },
    async listSessions(params) {
      return [...sessions.values()].filter((s) => s.workspace_id === params.workspaceId);
    },
    async getSessionById(wsId, sessionId) {
      return [...sessions.values()].find((s) => s.workspace_id === wsId && s.id === sessionId) ?? null;
    },
    async getSessionByShareSlug(slug) {
      return [...sessions.values()].find((s) => s.share_slug === slug && s.visibility === "public_link") ?? null;
    },
    async updateSessionShare(params) {
      const s = [...sessions.values()].find((x) => x.workspace_id === params.workspaceId && x.id === params.sessionId);
      if (!s) return null;
      s.visibility = params.visibility;
      s.share_slug = params.shareSlug ?? null;
      return s;
    },
    async addSessionComment(params) {
      const s = [...sessions.values()].find((x) => x.workspace_id === params.workspaceId && x.id === params.sessionId);
      if (!s) return null;
      const comment = { id: uuid(), ...params, body_markdown: params.bodyMarkdown, is_steering: params.isSteering };
      s.comments.push(comment);
      return comment;
    },
    async searchWorkspace(wsId, _uid, input) {
      const hits: any[] = [];
      for (const s of sessions.values()) {
        if (s.workspace_id !== wsId) continue;
        for (const e of s.events) {
          if (e.content_text.toLowerCase().includes(input.q.toLowerCase())) {
            hits.push({
              passageId: `session:${s.id}`,
              source: "session",
              score: 0.9,
              matchType: "fts",
              snippet: e.content_text,
              createdAt: new Date().toISOString(),
              session: {
                id: s.id,
                title: s.title,
                agentType: s.agent_type,
                repoName: s.repo_name,
                branch: s.branch,
                authorName: "Alice",
                status: s.status,
                startSeq: 0,
                endSeq: s.events.length - 1,
              },
            });
            break;
          }
        }
      }
      return hits;
    },
    async fetchPassageEvidence(wsId, _uid, passageId) {
      const sid = passageId.replace(/^session:/, "");
      const s = [...sessions.values()].find((x) => x.workspace_id === wsId && x.id === sid);
      if (!s) return null;
      return { source: "session" as const, session: s, targetRange: { startSeq: 0, endSeq: s.events.length }, events: s.events };
    },
    async listChannels(wsId) {
      return [...channels.values()].filter((c) => c.workspace_id === wsId);
    },
    async createChannel(params) {
      const ch = { id: uuid(), workspace_id: params.workspaceId, slug: params.slug, name: params.name, description: params.description };
      channels.set(`${params.workspaceId}:${params.slug}`, ch);
      return ch;
    },
    async listChannelMessages(wsId, slug) {
      return messages.filter((m) => m.workspace_id === wsId && m.channel_slug === slug);
    },
    async listThreadReplies() {
      return [];
    },
    async postBoardMessage(params) {
      const msg = { id: uuid(), workspace_id: params.workspaceId, channel_slug: params.channelSlug, body_markdown: params.bodyMarkdown };
      messages.push(msg);
      return msg;
    },
    async listNotifications() {
      return [];
    },
    async markNotificationsRead() {},
    async getWorkspaceAnalytics(wsId) {
      const wsSessions = [...sessions.values()].filter((s) => s.workspace_id === wsId);
      return {
        summary: {
          totalSessions: wsSessions.length,
          liveSessions: wsSessions.filter((s) => s.status === "live").length,
          totalEvents: wsSessions.reduce((acc, s) => acc + s.events.length, 0),
          totalInputTokens: 0,
          totalOutputTokens: 0,
          activeMembers: 1,
          totalBoardMessages: messages.length,
        },
        byAgent: [],
        byRepo: [],
        daily: [],
      };
    },
    async recordUploadedAsset(params) {
      return { id: uuid(), ...params };
    },
    async getUploadedAsset() {
      return null;
    },
    async saveMemory(params) {
      const existing = params.input.memoryKey
        ? [...memories.values()].find(
            (m) => m.workspace_id === params.workspaceId && m.memory_key === params.input.memoryKey
          )
        : undefined;
      const rec = {
        id: existing?.id ?? uuid(),
        workspace_id: params.workspaceId,
        user_id: params.userId,
        repo_name: params.input.repoName ?? null,
        memory_key: params.input.memoryKey ?? null,
        memory_type: params.input.memoryType,
        title: params.input.title,
        content_markdown: params.input.contentMarkdown,
        tags: params.input.tags ?? [],
        source_agent: params.input.sourceAgent ?? null,
        pinned: params.input.pinned ?? false,
        updated_at: new Date(),
      };
      memories.set(rec.id, rec);
      return rec;
    },
    async listMemories(params) {
      return [...memories.values()].filter((m) => m.workspace_id === params.workspaceId);
    },
    async updateMemory(params) {
      const m = memories.get(params.id);
      if (!m || m.workspace_id !== params.workspaceId) return null;
      Object.assign(m, {
        title: params.patch.title ?? m.title,
        content_markdown: params.patch.contentMarkdown ?? m.content_markdown,
        pinned: params.patch.pinned ?? m.pinned,
      });
      return m;
    },
    async deleteMemory(wsId, id) {
      const m = memories.get(id);
      if (!m || m.workspace_id !== wsId) return false;
      return memories.delete(id);
    },
    async recallContext(wsId, _uid, input) {
      const all = [...memories.values()].filter(
        (m) =>
          m.workspace_id === wsId &&
          (!input.repo || !m.repo_name || m.repo_name.toLowerCase() === input.repo.toLowerCase())
      );
      return {
        pinnedMemories: all.filter((m) => m.pinned),
        memories: all.filter((m) => !m.pinned),
        recentHandoffs: [],
        recentSessions: [],
        contextMarkdown: all.map((m) => `- ${m.title}: ${m.content_markdown}`).join("\n"),
      };
    },
  };
}

describe("@closedcrawl/api", () => {
  it("supports register, PAT auth, ingest, search, share, board, and Streamable HTTP MCP", async () => {
    const repo = createFakeRepo();
    const storage = new LocalDiskStorage(join(tmpdir(), `closedcrawl-test-${Date.now()}`));
    const { app } = await buildApp({
      repo,
      storage,
      jwtSecret: "test-secret-key-at-least-32-chars-long",
      publicUrl: "http://localhost:3000",
    });

    // 1. Register first user & auto-create workspace
    const regRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "alice@example.com", password: "password123", name: "Alice", workspaceName: "Core Team" },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    expect(regBody.auth.workspaceName).toBe("Core Team");
    const jwt = regBody.token as string;

    // 2. Create API token (PAT)
    const patRes = await app.inject({
      method: "POST",
      url: "/api/tokens",
      headers: { authorization: `Bearer ${jwt}` },
      payload: { name: "MacBook CLI" },
    });
    expect(patRes.statusCode).toBe(201);
    const rawPat = patRes.json().rawToken as string;
    expect(rawPat.startsWith("cc_pat_")).toBe(true);

    // 3. Ingest session batch via PAT
    const ingRes = await app.inject({
      method: "POST",
      url: "/api/ingest/batch",
      headers: { authorization: `Bearer ${rawPat}` },
      payload: {
        session: {
          externalId: "claude-sess-1",
          agentType: "claude-code",
          title: "Fix pgvector index query",
          repoName: "closedcrawl",
          branch: "main",
        },
        events: [
          {
            seq: 0,
            role: "user",
            eventType: "message",
            contentText: "Why did pgvector cosine search fail?",
          },
        ],
      },
    });
    expect(ingRes.statusCode).toBe(200);
    const sessionId = ingRes.json().sessionId as string;

    // 4. Search & public link share
    const searchRes = await app.inject({
      method: "GET",
      url: "/api/search?q=pgvector",
      headers: { authorization: `Bearer ${rawPat}` },
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().count).toBe(1);

    const shareRes = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${sessionId}/share`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { visibility: "public_link" },
    });
    expect(shareRes.statusCode).toBe(200);
    const slug = shareRes.json().session.share_slug as string;

    const publicRes = await app.inject({ method: "GET", url: `/api/share/${slug}` });
    expect(publicRes.statusCode).toBe(200);
    expect(publicRes.json().session.title).toBe("Fix pgvector index query");

    // 5. Post to Agent Board
    const boardRes = await app.inject({
      method: "POST",
      url: "/api/board/messages",
      headers: { authorization: `Bearer ${rawPat}` },
      payload: { channelSlug: "handoffs", bodyMarkdown: "Ready for @alice review", authorAgent: "claude-code" },
    });
    expect(boardRes.statusCode).toBe(201);

    // 6. Test Streamable HTTP MCP endpoint
    const mcpRes = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${rawPat}`,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "test_connection", arguments: {} },
      },
    });
    expect(mcpRes.statusCode).toBe(200);
    expect(mcpRes.body).toContain("Core Team");

    // 7. Test Shared Agent Memory save & recall over MCP + REST
    const memSaveRes = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${rawPat}`,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      payload: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "closedcrawl_memory_save",
          arguments: {
            memoryKey: "auth-pattern",
            repoName: "closedcrawl",
            memoryType: "architecture",
            title: "Token auth prefix",
            contentMarkdown: "Always validate cc_pat_ bearer tokens via SHA-256 hash lookup.",
            pinned: true,
            sourceAgent: "claude-code",
          },
        },
      },
    });
    expect(memSaveRes.statusCode).toBe(200);
    expect(memSaveRes.body).toContain("Token auth prefix");

    const recallRes = await app.inject({
      method: "GET",
      url: "/api/memories/recall?repo=closedcrawl",
      headers: { authorization: `Bearer ${rawPat}` },
    });
    expect(recallRes.statusCode).toBe(200);
    expect(recallRes.json().pinnedMemories).toHaveLength(1);
    expect(recallRes.json().contextMarkdown).toContain("cc_pat_");

    await app.close();
  });
});

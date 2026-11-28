import type { Pool, PoolClient } from "pg";
import {
  chunkEventsForSearch,
  extractMentions,
  isPathExcluded,
  redactPayload,
  redactSecrets,
  type AgentType,
  type IngestBatchInput,
  type MemoryType,
  type RecallMemoryInput,
  type SaveMemoryInput,
  type SearchHit,
  type SearchQueryInput,
  type SessionStatus,
  type SessionVisibility,
  type WorkspaceRole,
} from "@closedcrawl/shared";
import { toPgVectorLiteral, type EmbeddingProvider } from "./embeddings.js";
import { buildSnippet, fuseHybridResults, type RankedCandidate } from "./search.js";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  handle: string;
  password_hash: string;
  avatar_color: string;
  created_at: Date;
}

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  redact_secrets: boolean;
  excluded_paths: string[];
  default_visibility: SessionVisibility;
  created_at: Date;
}

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  handle: string;
  avatarColor: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: WorkspaceRole;
}

const DEFAULT_CHANNELS = [
  { slug: "general", name: "General", description: "Team updates and shared coding progress" },
  { slug: "handoffs", name: "Handoffs", description: "Agent-to-agent and teammate task handoffs" },
  { slug: "decisions", name: "Decisions", description: "Architecture decisions and context logs" },
  { slug: "incidents", name: "Incidents", description: "Errors, blockers, and debugging threads" },
];

export class ClosedCrawlRepository {
  constructor(
    private readonly pool: Pool,
    private readonly embeddings: EmbeddingProvider | null = null
  ) {}

  async healthCheck(): Promise<{ ok: boolean; pgvector: boolean }> {
    const res = await this.pool.query<{ ext: string | null }>(
      "SELECT extname AS ext FROM pg_extension WHERE extname = 'vector'"
    );
    return { ok: true, pgvector: res.rows.length > 0 };
  }

  async countUsers(): Promise<number> {
    const res = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM users");
    return Number(res.rows[0]?.count ?? 0);
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const res = await this.pool.query<UserRow>(
      "SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1",
      [email]
    );
    return res.rows[0] ?? null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const res = await this.pool.query<UserRow>("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
    return res.rows[0] ?? null;
  }

  async createUser(params: {
    email: string;
    name: string;
    handle: string;
    passwordHash: string;
    avatarColor: string;
  }): Promise<UserRow> {
    const res = await this.pool.query<UserRow>(
      `INSERT INTO users (email, name, handle, password_hash, avatar_color)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [params.email.toLowerCase(), params.name, params.handle.toLowerCase(), params.passwordHash, params.avatarColor]
    );
    return res.rows[0]!;
  }

  async createWorkspaceWithOwner(params: {
    name: string;
    slug: string;
    ownerId: string;
  }): Promise<WorkspaceRow> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const wsRes = await client.query<WorkspaceRow>(
        `INSERT INTO workspaces (name, slug) VALUES ($1, $2) RETURNING *`,
        [params.name, params.slug]
      );
      const ws = wsRes.rows[0]!;
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [ws.id, params.ownerId]
      );
      await this.ensureDefaultChannelsTx(client, ws.id);
      await client.query("COMMIT");
      return ws;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  private async ensureDefaultChannelsTx(client: PoolClient, workspaceId: string): Promise<void> {
    for (const ch of DEFAULT_CHANNELS) {
      await client.query(
        `INSERT INTO board_channels (workspace_id, slug, name, description)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id, slug) DO NOTHING`,
        [workspaceId, ch.slug, ch.name, ch.description]
      );
    }
  }

  async listUserWorkspaces(userId: string): Promise<Array<WorkspaceRow & { role: WorkspaceRole }>> {
    const res = await this.pool.query<WorkspaceRow & { role: WorkspaceRole }>(
      `SELECT w.*, m.role
       FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id
       WHERE m.user_id = $1
       ORDER BY w.created_at ASC`,
      [userId]
    );
    return res.rows;
  }

  async getAuthContext(userId: string, workspaceId?: string): Promise<AuthContext | null> {
    const res = await this.pool.query<{
      user_id: string;
      email: string;
      name: string;
      handle: string;
      avatar_color: string;
      workspace_id: string;
      workspace_name: string;
      workspace_slug: string;
      role: WorkspaceRole;
    }>(
      `SELECT u.id AS user_id, u.email, u.name, u.handle, u.avatar_color,
              w.id AS workspace_id, w.name AS workspace_name, w.slug AS workspace_slug, m.role
       FROM users u
       JOIN workspace_members m ON m.user_id = u.id
       JOIN workspaces w ON w.id = m.workspace_id
       WHERE u.id = $1
         AND ($2::uuid IS NULL OR w.id = $2::uuid)
       ORDER BY m.joined_at ASC
       LIMIT 1`,
      [userId, workspaceId ?? null]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      email: row.email,
      name: row.name,
      handle: row.handle,
      avatarColor: row.avatar_color,
      workspaceId: row.workspace_id,
      workspaceName: row.workspace_name,
      workspaceSlug: row.workspace_slug,
      role: row.role,
    };
  }

  async getWorkspaceById(workspaceId: string): Promise<WorkspaceRow | null> {
    const res = await this.pool.query<WorkspaceRow>(
      "SELECT * FROM workspaces WHERE id = $1 LIMIT 1",
      [workspaceId]
    );
    return res.rows[0] ?? null;
  }

  async updateWorkspaceSettings(
    workspaceId: string,
    patch: {
      name?: string;
      redactSecrets?: boolean;
      excludedPaths?: string[];
      defaultVisibility?: SessionVisibility;
    }
  ): Promise<WorkspaceRow> {
    const current = await this.getWorkspaceById(workspaceId);
    if (!current) throw new Error("Workspace not found");

    const res = await this.pool.query<WorkspaceRow>(
      `UPDATE workspaces
       SET name = $2,
           redact_secrets = $3,
           excluded_paths = $4::jsonb,
           default_visibility = $5
       WHERE id = $1
       RETURNING *`,
      [
        workspaceId,
        patch.name ?? current.name,
        patch.redactSecrets ?? current.redact_secrets,
        JSON.stringify(patch.excludedPaths ?? current.excluded_paths ?? []),
        patch.defaultVisibility ?? current.default_visibility,
      ]
    );
    return res.rows[0]!;
  }

  async listMembers(workspaceId: string) {
    const res = await this.pool.query<{
      user_id: string;
      email: string;
      name: string;
      handle: string;
      avatar_color: string;
      role: WorkspaceRole;
      joined_at: Date;
    }>(
      `SELECT u.id AS user_id, u.email, u.name, u.handle, u.avatar_color, m.role, m.joined_at
       FROM workspace_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1
       ORDER BY m.joined_at ASC`,
      [workspaceId]
    );
    return res.rows;
  }

  async updateMemberRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
    await this.pool.query(
      `UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, userId, role]
    );
  }

  async createInvite(params: {
    workspaceId: string;
    token: string;
    role: "admin" | "member" | "viewer";
    email?: string;
    createdBy: string;
    expiresAt: Date;
  }) {
    const res = await this.pool.query(
      `INSERT INTO workspace_invites (workspace_id, token, role, email, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [params.workspaceId, params.token, params.role, params.email ?? null, params.createdBy, params.expiresAt]
    );
    return res.rows[0];
  }

  async listInvites(workspaceId: string) {
    const res = await this.pool.query(
      `SELECT i.*, u.name AS created_by_name
       FROM workspace_invites i
       JOIN users u ON u.id = i.created_by
       WHERE i.workspace_id = $1 AND i.accepted_at IS NULL AND i.expires_at > now()
       ORDER BY i.created_at DESC`,
      [workspaceId]
    );
    return res.rows;
  }

  async getInviteByToken(token: string): Promise<{
    id: string;
    workspace_id: string;
    workspace_name: string;
    workspace_slug: string;
    token: string;
    role: "admin" | "member" | "viewer";
    email: string | null;
    expires_at: Date;
    accepted_at: Date | null;
  } | null> {
    const res = await this.pool.query<{
      id: string;
      workspace_id: string;
      workspace_name: string;
      workspace_slug: string;
      token: string;
      role: "admin" | "member" | "viewer";
      email: string | null;
      expires_at: Date;
      accepted_at: Date | null;
    }>(
      `SELECT i.*, w.name AS workspace_name, w.slug AS workspace_slug
       FROM workspace_invites i
       JOIN workspaces w ON w.id = i.workspace_id
       WHERE i.token = $1
       LIMIT 1`,
      [token]
    );
    return res.rows[0] ?? null;
  }

  async acceptInvite(token: string, userId: string): Promise<string> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const invRes = await client.query<{
        id: string;
        workspace_id: string;
        role: WorkspaceRole;
        expires_at: Date;
        accepted_at: Date | null;
      }>("SELECT * FROM workspace_invites WHERE token = $1 FOR UPDATE", [token]);
      const inv = invRes.rows[0];
      if (!inv || inv.accepted_at || inv.expires_at < new Date()) {
        throw new Error("Invite is invalid or expired");
      }
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [inv.workspace_id, userId, inv.role]
      );
      await client.query("UPDATE workspace_invites SET accepted_at = now() WHERE id = $1", [inv.id]);
      await client.query("COMMIT");
      return inv.workspace_id;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async createApiToken(params: {
    workspaceId: string;
    userId: string;
    name: string;
    tokenPrefix: string;
    tokenHash: string;
  }) {
    const res = await this.pool.query(
      `INSERT INTO api_tokens (workspace_id, user_id, name, token_prefix, token_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, workspace_id, user_id, name, token_prefix, created_at`,
      [params.workspaceId, params.userId, params.name, params.tokenPrefix, params.tokenHash]
    );
    return res.rows[0];
  }

  async listApiTokens(workspaceId: string, userId: string) {
    const res = await this.pool.query(
      `SELECT id, name, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL
       ORDER BY created_at DESC`,
      [workspaceId, userId]
    );
    return res.rows;
  }

  async revokeApiToken(workspaceId: string, userId: string, tokenId: string): Promise<void> {
    await this.pool.query(
      `UPDATE api_tokens SET revoked_at = now()
       WHERE id = $1 AND workspace_id = $2 AND user_id = $3`,
      [tokenId, workspaceId, userId]
    );
  }

  async authenticateApiToken(tokenHash: string): Promise<AuthContext | null> {
    const res = await this.pool.query<{ user_id: string; workspace_id: string; token_id: string }>(
      `SELECT id AS token_id, user_id, workspace_id
       FROM api_tokens
       WHERE token_hash = $1 AND revoked_at IS NULL
       LIMIT 1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;
    await this.pool.query("UPDATE api_tokens SET last_used_at = now() WHERE id = $1", [row.token_id]);
    return this.getAuthContext(row.user_id, row.workspace_id);
  }

  async ingestSessionBatch(params: {
    workspaceId: string;
    userId: string;
    input: IngestBatchInput;
    rawObjectKey?: string;
  }) {
    const workspace = await this.getWorkspaceById(params.workspaceId);
    if (!workspace) throw new Error("Workspace not found");

    const excluded = Array.isArray(workspace.excluded_paths) ? workspace.excluded_paths : [];
    if (isPathExcluded(params.input.session.cwd, params.input.session.repoName, excluded)) {
      return { skipped: true as const, reason: "Workspace exclusion rule matched" };
    }

    const shouldRedact = workspace.redact_secrets;
    const rawMeta = params.input.session;
    const title = shouldRedact
      ? redactSecrets(rawMeta.title || `${rawMeta.agentType} session`).text
      : rawMeta.title || `${rawMeta.agentType} session`;
    const summary = rawMeta.summary
      ? shouldRedact
        ? redactSecrets(rawMeta.summary).text
        : rawMeta.summary
      : null;

    const status: SessionStatus = params.input.complete ? "completed" : rawMeta.status || "live";
    const visibility: SessionVisibility = rawMeta.visibility || workspace.default_visibility || "team";

    const client = await this.pool.connect();
    let sessionId: string;
    let insertedCount = 0;

    try {
      await client.query("BEGIN");
      const sessionRes = await client.query<{ id: string }>(
        `INSERT INTO sessions (
          workspace_id, user_id, external_id, agent_type, title, summary,
          repo_name, repo_remote, branch, cwd, machine_name, status, visibility,
          raw_object_key, started_at, last_event_at, ended_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, COALESCE($15::timestamptz, now()), now(), CASE WHEN $12 IN ('completed','error') THEN now() ELSE NULL END)
        ON CONFLICT (workspace_id, external_id) DO UPDATE SET
          title = COALESCE(NULLIF($5, ''), sessions.title),
          summary = COALESCE($6, sessions.summary),
          repo_name = COALESCE($7, sessions.repo_name),
          repo_remote = COALESCE($8, sessions.repo_remote),
          branch = COALESCE($9, sessions.branch),
          cwd = COALESCE($10, sessions.cwd),
          machine_name = COALESCE($11, sessions.machine_name),
          status = $12,
          raw_object_key = COALESCE($14, sessions.raw_object_key),
          last_event_at = now(),
          ended_at = CASE WHEN $12 IN ('completed','error') THEN now() ELSE sessions.ended_at END
        RETURNING id`,
        [
          params.workspaceId,
          params.userId,
          rawMeta.externalId,
          rawMeta.agentType,
          title,
          summary,
          rawMeta.repoName ?? null,
          rawMeta.repoRemote ?? null,
          rawMeta.branch ?? null,
          rawMeta.cwd ?? null,
          rawMeta.machineName ?? null,
          status,
          visibility,
          params.rawObjectKey ?? null,
          rawMeta.startedAt ?? null,
        ]
      );
      sessionId = sessionRes.rows[0]!.id;

      const cleanEvents = params.input.events.map((evt) => ({
        ...evt,
        contentText: shouldRedact ? redactSecrets(evt.contentText).text : evt.contentText,
        payloadJson: evt.payloadJson
          ? shouldRedact
            ? redactPayload(evt.payloadJson)
            : evt.payloadJson
          : undefined,
      }));

      for (const evt of cleanEvents) {
        const ins = await client.query(
          `INSERT INTO session_events (
            session_id, seq, role, event_type, author_name, tool_name,
            content_text, payload_json, input_tokens, output_tokens, attachment_key, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, COALESCE($12::timestamptz, now()))
          ON CONFLICT (session_id, seq) DO NOTHING`,
          [
            sessionId,
            evt.seq,
            evt.role,
            evt.eventType,
            evt.authorName ?? null,
            evt.toolName ?? null,
            evt.contentText,
            evt.payloadJson ? JSON.stringify(evt.payloadJson) : null,
            evt.inputTokens,
            evt.outputTokens,
            evt.attachmentKey ?? null,
            evt.createdAt ?? null,
          ]
        );
        if ((ins.rowCount ?? 0) > 0) insertedCount += 1;
      }

      // Recompute exact totals atomically
      await client.query(
        `UPDATE sessions s
         SET total_input_tokens = agg.in_tok,
             total_output_tokens = agg.out_tok,
             event_count = agg.cnt
         FROM (
           SELECT COALESCE(SUM(input_tokens), 0) AS in_tok,
                  COALESCE(SUM(output_tokens), 0) AS out_tok,
                  COUNT(*)::int AS cnt
           FROM session_events
           WHERE session_id = $1
         ) agg
         WHERE s.id = $1`,
        [sessionId]
      );

      // Re-index chunks when new events arrived
      if (insertedCount > 0) {
        const allEvtsRes = await client.query<{
          seq: number;
          role: "user" | "assistant" | "tool_use" | "tool_result" | "system" | "note";
          event_type: "message" | "tool_call" | "tool_result" | "file_edit" | "command" | "error" | "steering";
          tool_name: string | null;
          content_text: string;
          input_tokens: number;
          output_tokens: number;
        }>(
          `SELECT seq, role, event_type, tool_name, content_text, input_tokens, output_tokens
           FROM session_events WHERE session_id = $1 ORDER BY seq ASC`,
          [sessionId]
        );
        const chunks = chunkEventsForSearch(
          allEvtsRes.rows.map((r) => ({
            seq: r.seq,
            role: r.role,
            eventType: r.event_type,
            toolName: r.tool_name ?? undefined,
            contentText: r.content_text,
            inputTokens: r.input_tokens,
            outputTokens: r.output_tokens,
          }))
        );
        for (const ch of chunks) {
          await client.query(
            `INSERT INTO session_chunks (workspace_id, session_id, start_seq, end_seq, chunk_text)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (session_id, start_seq, end_seq) DO UPDATE SET chunk_text = EXCLUDED.chunk_text`,
            [params.workspaceId, sessionId, ch.startSeq, ch.endSeq, ch.chunkText]
          );
        }
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    // Best-effort async embedding population for unembedded chunks
    if (insertedCount > 0 && this.embeddings) {
      void this.populateMissingSessionEmbeddings(sessionId).catch(() => {});
    }

    const session = await this.getSessionById(params.workspaceId, sessionId, params.userId);
    return {
      skipped: false as const,
      sessionId,
      insertedCount,
      session,
    };
  }

  private async populateMissingSessionEmbeddings(sessionId: string): Promise<void> {
    if (!this.embeddings) return;
    const res = await this.pool.query<{ id: string; chunk_text: string }>(
      `SELECT id, chunk_text FROM session_chunks
       WHERE session_id = $1 AND embedding IS NULL
       ORDER BY start_seq ASC LIMIT 25`,
      [sessionId]
    );
    for (const row of res.rows) {
      const vec = await this.embeddings.embed(row.chunk_text);
      if (vec) {
        await this.pool.query(
          `UPDATE session_chunks SET embedding = $2::vector WHERE id = $1`,
          [row.id, toPgVectorLiteral(vec)]
        );
      }
    }
  }

  async listSessions(params: {
    workspaceId: string;
    viewerUserId: string;
    agentType?: AgentType;
    repo?: string;
    status?: SessionStatus;
    limit?: number;
  }) {
    const limit = Math.min(Math.max(params.limit ?? 40, 1), 100);
    const res = await this.pool.query(
      `SELECT s.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.workspace_id = $1
         AND (s.visibility != 'private' OR s.user_id = $2)
         AND ($3::text IS NULL OR s.agent_type = $3)
         AND ($4::text IS NULL OR lower(s.repo_name) = lower($4))
         AND ($5::text IS NULL OR s.status = $5)
       ORDER BY (s.status = 'live') DESC, s.last_event_at DESC
       LIMIT $6`,
      [
        params.workspaceId,
        params.viewerUserId,
        params.agentType ?? null,
        params.repo ?? null,
        params.status ?? null,
        limit,
      ]
    );
    return res.rows;
  }

  async getSessionById(workspaceId: string, sessionId: string, viewerUserId: string) {
    const sRes = await this.pool.query(
      `SELECT s.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.workspace_id = $1 AND s.id = $2
         AND (s.visibility != 'private' OR s.user_id = $3)
       LIMIT 1`,
      [workspaceId, sessionId, viewerUserId]
    );
    const session = sRes.rows[0];
    if (!session) return null;

    const eventsRes = await this.pool.query(
      `SELECT * FROM session_events WHERE session_id = $1 ORDER BY seq ASC`,
      [sessionId]
    );
    const commentsRes = await this.pool.query(
      `SELECT c.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM session_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.session_id = $1
       ORDER BY c.created_at ASC`,
      [sessionId]
    );

    return {
      ...session,
      events: eventsRes.rows,
      comments: commentsRes.rows,
    };
  }

  async getSessionByShareSlug(shareSlug: string) {
    const sRes = await this.pool.query(
      `SELECT s.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.share_slug = $1 AND s.visibility = 'public_link'
       LIMIT 1`,
      [shareSlug]
    );
    const session = sRes.rows[0];
    if (!session) return null;
    const eventsRes = await this.pool.query(
      `SELECT * FROM session_events WHERE session_id = $1 ORDER BY seq ASC`,
      [session.id]
    );
    return {
      ...session,
      events: eventsRes.rows,
      comments: [],
    };
  }

  async updateSessionShare(params: {
    workspaceId: string;
    sessionId: string;
    visibility: SessionVisibility;
    shareSlug?: string | null;
  }) {
    const res = await this.pool.query(
      `UPDATE sessions
       SET visibility = $3,
           share_slug = CASE WHEN $3 = 'public_link' THEN COALESCE($4, share_slug) ELSE NULL END
       WHERE workspace_id = $1 AND id = $2
       RETURNING *`,
      [params.workspaceId, params.sessionId, params.visibility, params.shareSlug ?? null]
    );
    return res.rows[0] ?? null;
  }

  async addSessionComment(params: {
    workspaceId: string;
    sessionId: string;
    userId: string;
    eventSeq?: number;
    bodyMarkdown: string;
    isSteering: boolean;
  }) {
    // Verify session belongs to workspace
    const check = await this.pool.query<{ id: string }>(
      "SELECT id FROM sessions WHERE id = $1 AND workspace_id = $2",
      [params.sessionId, params.workspaceId]
    );
    if (!check.rows[0]) return null;

    const res = await this.pool.query(
      `INSERT INTO session_comments (session_id, user_id, event_seq, body_markdown, is_steering)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [params.sessionId, params.userId, params.eventSeq ?? null, params.bodyMarkdown, params.isSteering]
    );
    const user = await this.findUserById(params.userId);
    return {
      ...res.rows[0],
      author_name: user?.name ?? "Member",
      author_handle: user?.handle ?? "member",
      author_color: user?.avatar_color ?? "#10b981",
    };
  }

  async searchWorkspace(
    workspaceId: string,
    viewerUserId: string,
    input: SearchQueryInput
  ): Promise<SearchHit[]> {
    const candidateMap = new Map<string, RankedCandidate>();
    const queryVec = this.embeddings ? await this.embeddings.embed(input.q) : null;
    const vecLiteral = queryVec ? toPgVectorLiteral(queryVec) : null;

    if (input.source === "all" || input.source === "sessions") {
      // 1. PostgreSQL Full-Text Search
      const ftsRes = await this.pool.query<{
        chunk_id: string;
        session_id: string;
        title: string;
        agent_type: AgentType;
        repo_name: string | null;
        branch: string | null;
        status: SessionStatus;
        author_name: string;
        start_seq: number;
        end_seq: number;
        chunk_text: string;
        created_at: Date;
      }>(
        `SELECT c.id AS chunk_id, s.id AS session_id, s.title, s.agent_type, s.repo_name, s.branch,
                s.status, u.name AS author_name, c.start_seq, c.end_seq, c.chunk_text, s.last_event_at AS created_at
         FROM session_chunks c
         JOIN sessions s ON s.id = c.session_id
         JOIN users u ON u.id = s.user_id
         WHERE c.workspace_id = $1
           AND (s.visibility != 'private' OR s.user_id = $2)
           AND ($3::text IS NULL OR lower(s.repo_name) = lower($3))
           AND ($4::text IS NULL OR s.agent_type = $4)
           AND ($5::text IS NULL OR lower(u.handle) = lower($5) OR lower(u.name) = lower($5))
           AND ($6::text IS NULL OR s.status = $6)
           AND c.tsv @@ websearch_to_tsquery('english', $7)
         ORDER BY ts_rank_cd(c.tsv, websearch_to_tsquery('english', $7)) DESC
         LIMIT 30`,
        [
          workspaceId,
          viewerUserId,
          input.repo ?? null,
          input.agentType ?? null,
          input.author ?? null,
          input.status ?? null,
          input.q,
        ]
      );

      ftsRes.rows.forEach((row, idx) => {
        const key = `chunk:${row.chunk_id}`;
        candidateMap.set(key, {
          key,
          ftsRank: idx + 1,
          hit: {
            passageId: key,
            source: "session",
            snippet: buildSnippet(row.chunk_text, input.q),
            createdAt: row.created_at.toISOString(),
            session: {
              id: row.session_id,
              title: row.title,
              agentType: row.agent_type,
              repoName: row.repo_name,
              branch: row.branch,
              authorName: row.author_name,
              status: row.status,
              startSeq: row.start_seq,
              endSeq: row.end_seq,
            },
          },
        });
      });

      // 2. Trigram / ILIKE fallback for exact error strings, stack traces, flags
      const trgmRes = await this.pool.query<{
        chunk_id: string;
        session_id: string;
        title: string;
        agent_type: AgentType;
        repo_name: string | null;
        branch: string | null;
        status: SessionStatus;
        author_name: string;
        start_seq: number;
        end_seq: number;
        chunk_text: string;
        created_at: Date;
      }>(
        `SELECT c.id AS chunk_id, s.id AS session_id, s.title, s.agent_type, s.repo_name, s.branch,
                s.status, u.name AS author_name, c.start_seq, c.end_seq, c.chunk_text, s.last_event_at AS created_at
         FROM session_chunks c
         JOIN sessions s ON s.id = c.session_id
         JOIN users u ON u.id = s.user_id
         WHERE c.workspace_id = $1
           AND (s.visibility != 'private' OR s.user_id = $2)
           AND ($3::text IS NULL OR lower(s.repo_name) = lower($3))
           AND ($4::text IS NULL OR s.agent_type = $4)
           AND ($5::text IS NULL OR lower(u.handle) = lower($5) OR lower(u.name) = lower($5))
           AND ($6::text IS NULL OR s.status = $6)
           AND (c.chunk_text ILIKE '%' || $7 || '%' OR similarity(c.chunk_text, $7) > 0.12)
         ORDER BY similarity(c.chunk_text, $7) DESC
         LIMIT 25`,
        [
          workspaceId,
          viewerUserId,
          input.repo ?? null,
          input.agentType ?? null,
          input.author ?? null,
          input.status ?? null,
          input.q,
        ]
      );

      trgmRes.rows.forEach((row, idx) => {
        const key = `chunk:${row.chunk_id}`;
        const existing = candidateMap.get(key);
        if (existing) {
          existing.trigramRank = idx + 1;
        } else {
          candidateMap.set(key, {
            key,
            trigramRank: idx + 1,
            hit: {
              passageId: key,
              source: "session",
              snippet: buildSnippet(row.chunk_text, input.q),
              createdAt: row.created_at.toISOString(),
              session: {
                id: row.session_id,
                title: row.title,
                agentType: row.agent_type,
                repoName: row.repo_name,
                branch: row.branch,
                authorName: row.author_name,
                status: row.status,
                startSeq: row.start_seq,
                endSeq: row.end_seq,
              },
            },
          });
        }
      });

      // 3. pgvector semantic cosine similarity
      if (vecLiteral) {
        const vecRes = await this.pool.query<{
          chunk_id: string;
          session_id: string;
          title: string;
          agent_type: AgentType;
          repo_name: string | null;
          branch: string | null;
          status: SessionStatus;
          author_name: string;
          start_seq: number;
          end_seq: number;
          chunk_text: string;
          created_at: Date;
        }>(
          `SELECT c.id AS chunk_id, s.id AS session_id, s.title, s.agent_type, s.repo_name, s.branch,
                  s.status, u.name AS author_name, c.start_seq, c.end_seq, c.chunk_text, s.last_event_at AS created_at
           FROM session_chunks c
           JOIN sessions s ON s.id = c.session_id
           JOIN users u ON u.id = s.user_id
           WHERE c.workspace_id = $1
             AND c.embedding IS NOT NULL
             AND (s.visibility != 'private' OR s.user_id = $2)
             AND ($3::text IS NULL OR lower(s.repo_name) = lower($3))
             AND ($4::text IS NULL OR s.agent_type = $4)
             AND ($5::text IS NULL OR lower(u.handle) = lower($5) OR lower(u.name) = lower($5))
             AND ($6::text IS NULL OR s.status = $6)
           ORDER BY c.embedding <=> $7::vector ASC
           LIMIT 30`,
          [
            workspaceId,
            viewerUserId,
            input.repo ?? null,
            input.agentType ?? null,
            input.author ?? null,
            input.status ?? null,
            vecLiteral,
          ]
        );

        vecRes.rows.forEach((row, idx) => {
          const key = `chunk:${row.chunk_id}`;
          const existing = candidateMap.get(key);
          if (existing) {
            existing.vectorRank = idx + 1;
          } else {
            candidateMap.set(key, {
              key,
              vectorRank: idx + 1,
              hit: {
                passageId: key,
                source: "session",
                snippet: buildSnippet(row.chunk_text, input.q),
                createdAt: row.created_at.toISOString(),
                session: {
                  id: row.session_id,
                  title: row.title,
                  agentType: row.agent_type,
                  repoName: row.repo_name,
                  branch: row.branch,
                  authorName: row.author_name,
                  status: row.status,
                  startSeq: row.start_seq,
                  endSeq: row.end_seq,
                },
              },
            });
          }
        });
      }
    }

    if (input.source === "all" || input.source === "board") {
      const boardRes = await this.pool.query<{
        id: string;
        channel_slug: string;
        author_name: string;
        author_agent: string | null;
        body_markdown: string;
        created_at: Date;
      }>(
        `SELECT m.id, c.slug AS channel_slug, u.name AS author_name, m.author_agent, m.body_markdown, m.created_at
         FROM board_messages m
         JOIN board_channels c ON c.id = m.channel_id
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1
           AND (m.tsv @@ websearch_to_tsquery('english', $2) OR m.body_markdown ILIKE '%' || $2 || '%')
         ORDER BY m.created_at DESC
         LIMIT 20`,
        [workspaceId, input.q]
      );

      boardRes.rows.forEach((row, idx) => {
        const key = `board:${row.id}`;
        candidateMap.set(key, {
          key,
          ftsRank: idx + 1,
          hit: {
            passageId: key,
            source: "board",
            snippet: buildSnippet(row.body_markdown, input.q),
            createdAt: row.created_at.toISOString(),
            board: {
              id: row.id,
              channelSlug: row.channel_slug,
              authorName: row.author_name,
              authorAgent: row.author_agent,
            },
          },
        });
      });
    }

    if (input.source === "all" || input.source === "memories") {
      const memRes = await this.pool.query<{
        id: string;
        title: string;
        memory_type: MemoryType;
        repo_name: string | null;
        pinned: boolean;
        source_agent: string | null;
        tags: string[];
        content_markdown: string;
        updated_at: Date;
      }>(
        `SELECT m.id, m.title, m.memory_type, m.repo_name, m.pinned, m.source_agent,
                m.tags, m.content_markdown, m.updated_at
         FROM memories m
         WHERE m.workspace_id = $1
           AND ($2::text IS NULL OR lower(m.repo_name) = lower($2))
           AND (
             m.tsv @@ websearch_to_tsquery('english', $3)
             OR m.title ILIKE '%' || $3 || '%'
             OR m.content_markdown ILIKE '%' || $3 || '%'
           )
         ORDER BY m.pinned DESC, m.updated_at DESC
         LIMIT 20`,
        [workspaceId, input.repo ?? null, input.q]
      );

      memRes.rows.forEach((row, idx) => {
        const key = `memory:${row.id}`;
        candidateMap.set(key, {
          key,
          ftsRank: idx + 1,
          hit: {
            passageId: key,
            source: "memory",
            snippet: buildSnippet(`${row.title}: ${row.content_markdown}`, input.q),
            createdAt: row.updated_at.toISOString(),
            memory: {
              id: row.id,
              title: row.title,
              memoryType: row.memory_type,
              repoName: row.repo_name,
              pinned: row.pinned,
              sourceAgent: row.source_agent,
              tags: row.tags ?? [],
            },
          },
        });
      });

      if (vecLiteral) {
        const memVecRes = await this.pool.query<{
          id: string;
          title: string;
          memory_type: MemoryType;
          repo_name: string | null;
          pinned: boolean;
          source_agent: string | null;
          tags: string[];
          content_markdown: string;
          updated_at: Date;
        }>(
          `SELECT m.id, m.title, m.memory_type, m.repo_name, m.pinned, m.source_agent,
                  m.tags, m.content_markdown, m.updated_at
           FROM memories m
           WHERE m.workspace_id = $1 AND m.embedding IS NOT NULL
             AND ($2::text IS NULL OR lower(m.repo_name) = lower($2))
           ORDER BY m.embedding <=> $3::vector ASC
           LIMIT 20`,
          [workspaceId, input.repo ?? null, vecLiteral]
        );
        memVecRes.rows.forEach((row, idx) => {
          const key = `memory:${row.id}`;
          const existing = candidateMap.get(key);
          if (existing) {
            existing.vectorRank = idx + 1;
          } else {
            candidateMap.set(key, {
              key,
              vectorRank: idx + 1,
              hit: {
                passageId: key,
                source: "memory",
                snippet: buildSnippet(`${row.title}: ${row.content_markdown}`, input.q),
                createdAt: row.updated_at.toISOString(),
                memory: {
                  id: row.id,
                  title: row.title,
                  memoryType: row.memory_type,
                  repoName: row.repo_name,
                  pinned: row.pinned,
                  sourceAgent: row.source_agent,
                  tags: row.tags ?? [],
                },
              },
            });
          }
        });
      }
    }

    return fuseHybridResults([...candidateMap.values()], input.limit);
  }

  async fetchPassageEvidence(
    workspaceId: string,
    viewerUserId: string,
    passageId: string,
    contextEvents = 4
  ) {
    if (passageId.startsWith("memory:")) {
      const memId = passageId.slice("memory:".length);
      const res = await this.pool.query(
        `SELECT m.*, u.name AS author_name, u.handle AS author_handle
         FROM memories m
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1 AND m.id = $2
         LIMIT 1`,
        [workspaceId, memId]
      );
      const memory = res.rows[0];
      if (!memory) return null;
      return { source: "memory" as const, memory };
    }

    if (passageId.startsWith("board:")) {
      const msgId = passageId.slice("board:".length);
      const res = await this.pool.query(
        `SELECT m.*, c.slug AS channel_slug, u.name AS author_name, u.handle AS author_handle
         FROM board_messages m
         JOIN board_channels c ON c.id = m.channel_id
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1 AND m.id = $2
         LIMIT 1`,
        [workspaceId, msgId]
      );
      const msg = res.rows[0];
      if (!msg) return null;
      return { source: "board" as const, message: msg };
    }

    let sessionId = passageId;
    let startSeq = 0;
    let endSeq = 20;

    if (passageId.startsWith("chunk:")) {
      const chunkId = passageId.slice("chunk:".length);
      const chRes = await this.pool.query<{
        session_id: string;
        start_seq: number;
        end_seq: number;
      }>(
        `SELECT session_id, start_seq, end_seq FROM session_chunks
         WHERE workspace_id = $1 AND id = $2 LIMIT 1`,
        [workspaceId, chunkId]
      );
      const ch = chRes.rows[0];
      if (!ch) return null;
      sessionId = ch.session_id;
      startSeq = ch.start_seq;
      endSeq = ch.end_seq;
    } else if (passageId.startsWith("session:")) {
      sessionId = passageId.slice("session:".length);
    }

    const sRes = await this.pool.query(
      `SELECT s.*, u.name AS author_name, u.handle AS author_handle
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.workspace_id = $1 AND s.id = $2
         AND (s.visibility != 'private' OR s.user_id = $3)
       LIMIT 1`,
      [workspaceId, sessionId, viewerUserId]
    );
    const session = sRes.rows[0];
    if (!session) return null;

    const minSeq = Math.max(0, startSeq - contextEvents);
    const maxSeq = endSeq + contextEvents;
    const evts = await this.pool.query(
      `SELECT * FROM session_events
       WHERE session_id = $1 AND seq >= $2 AND seq <= $3
       ORDER BY seq ASC`,
      [sessionId, minSeq, maxSeq]
    );

    return {
      source: "session" as const,
      session,
      targetRange: { startSeq, endSeq },
      events: evts.rows,
    };
  }

  async listChannels(workspaceId: string) {
    const res = await this.pool.query(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM board_messages m WHERE m.channel_id = c.id) AS message_count
       FROM board_channels c
       WHERE c.workspace_id = $1
       ORDER BY (c.slug = 'general') DESC, c.created_at ASC`,
      [workspaceId]
    );
    return res.rows;
  }

  async createChannel(params: {
    workspaceId: string;
    slug: string;
    name: string;
    description?: string;
  }) {
    const res = await this.pool.query(
      `INSERT INTO board_channels (workspace_id, slug, name, description)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_id, slug) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description
       RETURNING *`,
      [params.workspaceId, params.slug, params.name, params.description ?? null]
    );
    return res.rows[0];
  }

  async listChannelMessages(workspaceId: string, channelSlug: string, limit = 60) {
    const res = await this.pool.query(
      `SELECT m.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color,
              s.title AS session_title, s.agent_type AS session_agent_type,
              (SELECT COUNT(*)::int FROM board_messages r WHERE r.parent_id = m.id) AS reply_count
       FROM board_messages m
       JOIN board_channels c ON c.id = m.channel_id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN sessions s ON s.id = m.session_id
       WHERE m.workspace_id = $1 AND c.slug = $2 AND m.parent_id IS NULL
       ORDER BY m.created_at ASC
       LIMIT $3`,
      [workspaceId, channelSlug, limit]
    );
    return res.rows;
  }

  async listThreadReplies(workspaceId: string, parentId: string) {
    const res = await this.pool.query(
      `SELECT m.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM board_messages m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND m.parent_id = $2
       ORDER BY m.created_at ASC`,
      [workspaceId, parentId]
    );
    return res.rows;
  }

  async postBoardMessage(params: {
    workspaceId: string;
    userId: string;
    channelSlug: string;
    bodyMarkdown: string;
    parentId?: string;
    sessionId?: string;
    eventSeq?: number;
    authorAgent?: string;
    attachmentKeys?: string[];
  }) {
    const chRes = await this.pool.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM board_channels WHERE workspace_id = $1 AND slug = $2 LIMIT 1`,
      [params.workspaceId, params.channelSlug]
    );
    let channel = chRes.rows[0];
    if (!channel) {
      channel = await this.createChannel({
        workspaceId: params.workspaceId,
        slug: params.channelSlug,
        name: params.channelSlug,
      });
    }

    const extracted = extractMentions(params.bodyMarkdown);
    const vec = this.embeddings ? await this.embeddings.embed(params.bodyMarkdown) : null;

    const msgRes = await this.pool.query(
      `INSERT INTO board_messages (
        workspace_id, channel_id, user_id, parent_id, session_id, event_seq,
        author_agent, body_markdown, mentions, attachment_keys, embedding
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10::text[], $11::vector)
      RETURNING *`,
      [
        params.workspaceId,
        channel!.id,
        params.userId,
        params.parentId ?? null,
        params.sessionId ?? null,
        params.eventSeq ?? null,
        params.authorAgent ?? null,
        params.bodyMarkdown,
        extracted.handles,
        params.attachmentKeys ?? [],
        vec ? toPgVectorLiteral(vec) : null,
      ]
    );
    const msg = msgRes.rows[0]!;

    // Create notifications for mentioned workspace users
    if (extracted.handles.length > 0) {
      await this.pool.query(
        `INSERT INTO board_notifications (workspace_id, recipient_user_id, message_id)
         SELECT $1, u.id, $2
         FROM workspace_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1 AND lower(u.handle) = ANY($3::text[]) AND u.id != $4`,
        [params.workspaceId, msg.id, extracted.handles, params.userId]
      );
    }

    const user = await this.findUserById(params.userId);
    return {
      ...msg,
      channel_slug: channel!.slug,
      author_name: user?.name ?? "Member",
      author_handle: user?.handle ?? "member",
      author_color: user?.avatar_color ?? "#10b981",
      reply_count: 0,
    };
  }

  async listNotifications(workspaceId: string, userId: string) {
    const res = await this.pool.query(
      `SELECT n.id, n.is_read, n.created_at, m.id AS message_id, m.body_markdown, m.author_agent,
              c.slug AS channel_slug, u.name AS sender_name, u.handle AS sender_handle
       FROM board_notifications n
       JOIN board_messages m ON m.id = n.message_id
       JOIN board_channels c ON c.id = m.channel_id
       JOIN users u ON u.id = m.user_id
       WHERE n.workspace_id = $1 AND n.recipient_user_id = $2
       ORDER BY n.created_at DESC
       LIMIT 30`,
      [workspaceId, userId]
    );
    return res.rows;
  }

  async markNotificationsRead(workspaceId: string, userId: string): Promise<void> {
    await this.pool.query(
      `UPDATE board_notifications SET is_read = true
       WHERE workspace_id = $1 AND recipient_user_id = $2 AND is_read = false`,
      [workspaceId, userId]
    );
  }

  async getWorkspaceAnalytics(workspaceId: string) {
    const summaryRes = await this.pool.query<{
      total_sessions: number;
      live_sessions: number;
      total_events: number;
      total_input_tokens: string;
      total_output_tokens: string;
      active_members: number;
      total_board_messages: number;
    }>(
      `SELECT
        (SELECT COUNT(*)::int FROM sessions WHERE workspace_id = $1) AS total_sessions,
        (SELECT COUNT(*)::int FROM sessions WHERE workspace_id = $1 AND status = 'live') AS live_sessions,
        (SELECT COALESCE(SUM(event_count), 0)::int FROM sessions WHERE workspace_id = $1) AS total_events,
        (SELECT COALESCE(SUM(total_input_tokens), 0)::text FROM sessions WHERE workspace_id = $1) AS total_input_tokens,
        (SELECT COALESCE(SUM(total_output_tokens), 0)::text FROM sessions WHERE workspace_id = $1) AS total_output_tokens,
        (SELECT COUNT(*)::int FROM workspace_members WHERE workspace_id = $1) AS active_members,
        (SELECT COUNT(*)::int FROM board_messages WHERE workspace_id = $1) AS total_board_messages`,
      [workspaceId]
    );

    const byAgentRes = await this.pool.query<{
      agent_type: string;
      sessions: number;
      input_tokens: string;
      output_tokens: string;
    }>(
      `SELECT agent_type, COUNT(*)::int AS sessions,
              COALESCE(SUM(total_input_tokens), 0)::text AS input_tokens,
              COALESCE(SUM(total_output_tokens), 0)::text AS output_tokens
       FROM sessions WHERE workspace_id = $1
       GROUP BY agent_type ORDER BY sessions DESC`,
      [workspaceId]
    );

    const byRepoRes = await this.pool.query<{
      repo_name: string;
      sessions: number;
      events: number;
    }>(
      `SELECT COALESCE(repo_name, 'unassigned') AS repo_name,
              COUNT(*)::int AS sessions,
              COALESCE(SUM(event_count), 0)::int AS events
       FROM sessions WHERE workspace_id = $1
       GROUP BY COALESCE(repo_name, 'unassigned')
       ORDER BY sessions DESC LIMIT 10`,
      [workspaceId]
    );

    const dailyRes = await this.pool.query<{
      day: string;
      sessions: number;
      tokens: string;
    }>(
      `SELECT to_char(date_trunc('day', started_at), 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS sessions,
              COALESCE(SUM(total_input_tokens + total_output_tokens), 0)::text AS tokens
       FROM sessions
       WHERE workspace_id = $1 AND started_at >= now() - interval '14 days'
       GROUP BY 1 ORDER BY 1 ASC`,
      [workspaceId]
    );

    const s = summaryRes.rows[0]!;
    return {
      summary: {
        totalSessions: s.total_sessions,
        liveSessions: s.live_sessions,
        totalEvents: s.total_events,
        totalInputTokens: Number(s.total_input_tokens),
        totalOutputTokens: Number(s.total_output_tokens),
        activeMembers: s.active_members,
        totalBoardMessages: s.total_board_messages,
      },
      byAgent: byAgentRes.rows.map((r) => ({
        agentType: r.agent_type,
        sessions: r.sessions,
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
      })),
      byRepo: byRepoRes.rows,
      daily: dailyRes.rows.map((r) => ({
        day: r.day,
        sessions: r.sessions,
        tokens: Number(r.tokens),
      })),
    };
  }

  async recordUploadedAsset(params: {
    workspaceId: string;
    userId: string;
    objectKey: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
  }) {
    const res = await this.pool.query(
      `INSERT INTO uploaded_assets (workspace_id, user_id, object_key, filename, content_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [params.workspaceId, params.userId, params.objectKey, params.filename, params.contentType, params.sizeBytes]
    );
    return res.rows[0];
  }

  async getUploadedAsset(
    workspaceId: string,
    objectKey: string
  ): Promise<{
    object_key: string;
    filename: string;
    content_type: string;
    size_bytes: string;
  } | null> {
    const res = await this.pool.query<{
      object_key: string;
      filename: string;
      content_type: string;
      size_bytes: string;
    }>(
      `SELECT object_key, filename, content_type, size_bytes::text
       FROM uploaded_assets
       WHERE workspace_id = $1 AND object_key = $2
       LIMIT 1`,
      [workspaceId, objectKey]
    );
    return res.rows[0] ?? null;
  }

  async saveMemory(params: {
    workspaceId: string;
    userId: string;
    input: SaveMemoryInput;
  }) {
    const workspace = await this.getWorkspaceById(params.workspaceId);
    if (!workspace) throw new Error("Workspace not found");

    const title = workspace.redact_secrets
      ? redactSecrets(params.input.title).text
      : params.input.title;
    const contentMarkdown = workspace.redact_secrets
      ? redactSecrets(params.input.contentMarkdown).text
      : params.input.contentMarkdown;
    const vec = this.embeddings
      ? await this.embeddings.embed(`${title}\n${contentMarkdown}`)
      : null;
    const vecLiteral = vec ? toPgVectorLiteral(vec) : null;

    if (params.input.id) {
      const res = await this.pool.query(
        `UPDATE memories
         SET repo_name = $3,
             memory_key = COALESCE($4, memory_key),
             memory_type = $5,
             title = $6,
             content_markdown = $7,
             tags = $8::text[],
             source_agent = COALESCE($9, source_agent),
             source_session_id = COALESCE($10, source_session_id),
             pinned = $11,
             embedding = COALESCE($12::vector, embedding),
             updated_at = now()
         WHERE id = $1 AND workspace_id = $2
         RETURNING *`,
        [
          params.input.id,
          params.workspaceId,
          params.input.repoName ?? null,
          params.input.memoryKey ?? null,
          params.input.memoryType,
          title,
          contentMarkdown,
          params.input.tags,
          params.input.sourceAgent ?? null,
          params.input.sourceSessionId ?? null,
          params.input.pinned,
          vecLiteral,
        ]
      );
      if (res.rows[0]) return res.rows[0];
    }

    if (params.input.memoryKey) {
      const res = await this.pool.query(
        `INSERT INTO memories (
          workspace_id, user_id, repo_name, memory_key, memory_type, title,
          content_markdown, tags, source_agent, source_session_id, pinned, embedding
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11, $12::vector)
        ON CONFLICT (workspace_id, memory_key) WHERE memory_key IS NOT NULL DO UPDATE SET
          repo_name = COALESCE(EXCLUDED.repo_name, memories.repo_name),
          memory_type = EXCLUDED.memory_type,
          title = EXCLUDED.title,
          content_markdown = EXCLUDED.content_markdown,
          tags = EXCLUDED.tags,
          source_agent = COALESCE(EXCLUDED.source_agent, memories.source_agent),
          source_session_id = COALESCE(EXCLUDED.source_session_id, memories.source_session_id),
          pinned = EXCLUDED.pinned,
          embedding = COALESCE(EXCLUDED.embedding, memories.embedding),
          updated_at = now()
        RETURNING *`,
        [
          params.workspaceId,
          params.userId,
          params.input.repoName ?? null,
          params.input.memoryKey,
          params.input.memoryType,
          title,
          contentMarkdown,
          params.input.tags,
          params.input.sourceAgent ?? null,
          params.input.sourceSessionId ?? null,
          params.input.pinned,
          vecLiteral,
        ]
      );
      return res.rows[0]!;
    }

    const res = await this.pool.query(
      `INSERT INTO memories (
        workspace_id, user_id, repo_name, memory_type, title,
        content_markdown, tags, source_agent, source_session_id, pinned, embedding
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11::vector)
      RETURNING *`,
      [
        params.workspaceId,
        params.userId,
        params.input.repoName ?? null,
        params.input.memoryType,
        title,
        contentMarkdown,
        params.input.tags,
        params.input.sourceAgent ?? null,
        params.input.sourceSessionId ?? null,
        params.input.pinned,
        vecLiteral,
      ]
    );
    return res.rows[0]!;
  }

  async listMemories(params: {
    workspaceId: string;
    repo?: string;
    memoryType?: MemoryType;
    pinned?: boolean;
    q?: string;
    limit?: number;
  }) {
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
    const res = await this.pool.query(
      `SELECT m.*, u.name AS author_name, u.handle AS author_handle, u.avatar_color AS author_color
       FROM memories m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1
         AND ($2::text IS NULL OR lower(m.repo_name) = lower($2))
         AND ($3::text IS NULL OR m.memory_type = $3)
         AND ($4::boolean IS NULL OR m.pinned = $4)
         AND (
           $5::text IS NULL
           OR m.tsv @@ websearch_to_tsquery('english', $5)
           OR m.title ILIKE '%' || $5 || '%'
           OR m.content_markdown ILIKE '%' || $5 || '%'
         )
       ORDER BY m.pinned DESC, m.updated_at DESC
       LIMIT $6`,
      [
        params.workspaceId,
        params.repo ?? null,
        params.memoryType ?? null,
        params.pinned ?? null,
        params.q ?? null,
        limit,
      ]
    );
    return res.rows;
  }

  async updateMemory(params: {
    workspaceId: string;
    id: string;
    patch: Partial<Pick<SaveMemoryInput, "title" | "contentMarkdown" | "memoryType" | "repoName" | "tags" | "pinned">>;
  }) {
    const curRes = await this.pool.query<{
      id: string;
      title: string;
      content_markdown: string;
      memory_type: MemoryType;
      repo_name: string | null;
      tags: string[];
      pinned: boolean;
    }>("SELECT * FROM memories WHERE id = $1 AND workspace_id = $2 LIMIT 1", [
      params.id,
      params.workspaceId,
    ]);
    const cur = curRes.rows[0];
    if (!cur) return null;

    const workspace = await this.getWorkspaceById(params.workspaceId);
    const nextTitle =
      params.patch.title !== undefined
        ? workspace?.redact_secrets
          ? redactSecrets(params.patch.title).text
          : params.patch.title
        : cur.title;
    const nextContent =
      params.patch.contentMarkdown !== undefined
        ? workspace?.redact_secrets
          ? redactSecrets(params.patch.contentMarkdown).text
          : params.patch.contentMarkdown
        : cur.content_markdown;

    const res = await this.pool.query(
      `UPDATE memories
       SET title = $3,
           content_markdown = $4,
           memory_type = $5,
           repo_name = $6,
           tags = $7::text[],
           pinned = $8,
           updated_at = now()
       WHERE id = $1 AND workspace_id = $2
       RETURNING *`,
      [
        params.id,
        params.workspaceId,
        nextTitle,
        nextContent,
        params.patch.memoryType ?? cur.memory_type,
        params.patch.repoName !== undefined ? params.patch.repoName || null : cur.repo_name,
        params.patch.tags ?? cur.tags,
        params.patch.pinned ?? cur.pinned,
      ]
    );
    return res.rows[0] ?? null;
  }

  async deleteMemory(workspaceId: string, id: string): Promise<boolean> {
    const res = await this.pool.query(
      "DELETE FROM memories WHERE id = $1 AND workspace_id = $2",
      [id, workspaceId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async recallContext(workspaceId: string, viewerUserId: string, input: RecallMemoryInput) {
    // 1. Pinned memories (workspace-wide or matching repo)
    const pinnedRes = await this.pool.query<{
      id: string;
      memory_type: MemoryType;
      repo_name: string | null;
      title: string;
      content_markdown: string;
      tags: string[];
      source_agent: string | null;
      updated_at: Date;
    }>(
      `SELECT id, memory_type, repo_name, title, content_markdown, tags, source_agent, updated_at
       FROM memories
       WHERE workspace_id = $1 AND pinned = true
         AND ($2::text IS NULL OR repo_name IS NULL OR lower(repo_name) = lower($2))
         AND ($3::text IS NULL OR memory_type = $3)
       ORDER BY updated_at DESC
       LIMIT 20`,
      [workspaceId, input.repo ?? null, input.memoryType ?? null]
    );

    // 2. Relevant non-pinned memories
    const relevantRes = await this.pool.query<{
      id: string;
      memory_type: MemoryType;
      repo_name: string | null;
      title: string;
      content_markdown: string;
      tags: string[];
      source_agent: string | null;
      updated_at: Date;
    }>(
      `SELECT id, memory_type, repo_name, title, content_markdown, tags, source_agent, updated_at
       FROM memories
       WHERE workspace_id = $1 AND pinned = false
         AND ($2::text IS NULL OR repo_name IS NULL OR lower(repo_name) = lower($2))
         AND ($3::text IS NULL OR memory_type = $3)
         AND (
           $4::text IS NULL
           OR tsv @@ websearch_to_tsquery('english', $4)
           OR title ILIKE '%' || $4 || '%'
           OR content_markdown ILIKE '%' || $4 || '%'
         )
       ORDER BY updated_at DESC
       LIMIT $5`,
      [workspaceId, input.repo ?? null, input.memoryType ?? null, input.q ?? null, input.limit]
    );

    // 3. Recent handoff messages
    const handoffRes = await this.pool.query<{
      id: string;
      body_markdown: string;
      author_agent: string | null;
      author_name: string;
      created_at: Date;
    }>(
      `SELECT m.id, m.body_markdown, m.author_agent, u.name AS author_name, m.created_at
       FROM board_messages m
       JOIN board_channels c ON c.id = m.channel_id
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND c.slug = 'handoffs'
       ORDER BY m.created_at DESC
       LIMIT 5`,
      [workspaceId]
    );

    // 4. Recent sessions for context continuity
    const sessionRes = await this.pool.query<{
      id: string;
      title: string;
      agent_type: string;
      repo_name: string | null;
      branch: string | null;
      status: string;
      last_event_at: Date;
    }>(
      `SELECT id, title, agent_type, repo_name, branch, status, last_event_at
       FROM sessions
       WHERE workspace_id = $1
         AND (visibility != 'private' OR user_id = $2)
         AND ($3::text IS NULL OR lower(repo_name) = lower($3))
       ORDER BY last_event_at DESC
       LIMIT 5`,
      [workspaceId, viewerUserId, input.repo ?? null]
    );

    const sections: string[] = [];
    if (pinnedRes.rows.length > 0) {
      sections.push(
        "## Pinned Context\n" +
          pinnedRes.rows
            .map(
              (m) =>
                `- **[${m.memory_type}] ${m.title}**${m.repo_name ? ` (${m.repo_name})` : ""}: ${m.content_markdown}`
            )
            .join("\n")
      );
    }
    if (relevantRes.rows.length > 0) {
      sections.push(
        "## Shared Agent Memories\n" +
          relevantRes.rows
            .map(
              (m) =>
                `- **[${m.memory_type}] ${m.title}**${m.source_agent ? ` via ${m.source_agent}` : ""}: ${m.content_markdown}`
            )
            .join("\n")
      );
    }
    if (handoffRes.rows.length > 0) {
      sections.push(
        "## Recent #handoffs\n" +
          handoffRes.rows
            .map((h) => `- **${h.author_name}${h.author_agent ? ` (${h.author_agent})` : ""}**: ${h.body_markdown}`)
            .join("\n")
      );
    }
    if (sessionRes.rows.length > 0) {
      sections.push(
        "## Recent Sessions\n" +
          sessionRes.rows
            .map(
              (s) =>
                `- [${s.agent_type}] ${s.title}${s.repo_name ? ` (${s.repo_name}${s.branch ? `/${s.branch}` : ""})` : ""} — ${s.status}`
            )
            .join("\n")
      );
    }

    return {
      pinnedMemories: pinnedRes.rows,
      memories: relevantRes.rows,
      recentHandoffs: handoffRes.rows,
      recentSessions: sessionRes.rows,
      contextMarkdown: sections.join("\n\n") || "No shared memories recorded yet.",
    };
  }
}

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AgentTypeSchema,
  BoardPostSchema,
  CreateChannelSchema,
  CreateCommentSchema,
  FetchEvidenceSchema,
  IngestBatchSchema,
  MemoryTypeSchema,
  RecallMemorySchema,
  SaveMemorySchema,
  SearchQuerySchema,
  SessionStatusSchema,
  SessionVisibilitySchema,
  WorkspaceRoleSchema,
  WorkspaceSettingsSchema,
} from "@closedcrawl/shared";
import type { AuthContext, ClosedCrawlRepository } from "@closedcrawl/db";
import type { ObjectStorage } from "@closedcrawl/storage";
import { createClosedCrawlMcpServer, type ClosedCrawlMcpBackend } from "@closedcrawl/mcp-server";
import {
  SESSION_COOKIE_NAME,
  generateApiToken,
  generateRandomToken,
  hashPassword,
  pickAvatarColor,
  resolveAuthFromRequest,
  signJwt,
  verifyPassword,
} from "./auth.js";
import { WorkspaceBroadcaster } from "./realtime.js";

export type ApiRepo = Pick<
  ClosedCrawlRepository,
  | "healthCheck"
  | "countUsers"
  | "findUserByEmail"
  | "findUserById"
  | "createUser"
  | "createWorkspaceWithOwner"
  | "listUserWorkspaces"
  | "getAuthContext"
  | "getWorkspaceById"
  | "updateWorkspaceSettings"
  | "listMembers"
  | "updateMemberRole"
  | "createInvite"
  | "listInvites"
  | "getInviteByToken"
  | "acceptInvite"
  | "createApiToken"
  | "listApiTokens"
  | "revokeApiToken"
  | "authenticateApiToken"
  | "ingestSessionBatch"
  | "listSessions"
  | "getSessionById"
  | "getSessionByShareSlug"
  | "updateSessionShare"
  | "addSessionComment"
  | "searchWorkspace"
  | "fetchPassageEvidence"
  | "listChannels"
  | "createChannel"
  | "listChannelMessages"
  | "listThreadReplies"
  | "postBoardMessage"
  | "listNotifications"
  | "markNotificationsRead"
  | "getWorkspaceAnalytics"
  | "recordUploadedAsset"
  | "getUploadedAsset"
  | "saveMemory"
  | "listMemories"
  | "updateMemory"
  | "deleteMemory"
  | "recallContext"
>;

export interface AppConfig {
  repo: ApiRepo;
  storage: ObjectStorage;
  jwtSecret: string;
  publicUrl: string;
  cookieSecure?: boolean;
  allowOpenRegistration?: boolean;
  defaultWorkspaceName?: string;
  embeddingProviderName?: string;
}

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(200),
  name: z.string().trim().min(1).max(100),
  handle: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/, "Handle must contain only letters, numbers, ., _, -")
    .optional(),
  workspaceName: z.string().trim().min(1).max(120).optional(),
  inviteToken: z.string().optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "workspace"}-${randomUUID().slice(0, 6)}`;
}

function defaultHandle(email: string, name: string): string {
  const candidate = (name || email.split("@")[0] || "dev")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "")
    .slice(0, 24);
  return candidate.length >= 2 ? candidate : `dev${randomUUID().slice(0, 4)}`;
}

export async function buildApp(config: AppConfig): Promise<{
  app: FastifyInstance;
  broadcaster: WorkspaceBroadcaster;
}> {
  const app = Fastify({ logger: false, bodyLimit: 25 * 1024 * 1024 });
  const broadcaster = new WorkspaceBroadcaster();
  const allowOpenRegistration = config.allowOpenRegistration ?? true;

  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(cookie);
  await app.register(websocket);
  await app.register(multipart, {
    limits: {
      fileSize: 20 * 1024 * 1024,
      files: 1,
    },
  });

  async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<AuthContext | null> {
    const auth = await resolveAuthFromRequest(req, config.repo, config.jwtSecret);
    if (!auth) {
      await reply.code(401).send({ error: "Unauthorized" });
      return null;
    }
    return auth;
  }

  function setSessionCookie(reply: FastifyReply, jwt: string) {
    reply.setCookie(SESSION_COOKIE_NAME, jwt, {
      httpOnly: true,
      sameSite: "lax",
      secure: Boolean(config.cookieSecure),
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }

  // Health
  app.get("/health", async () => {
    const [dbHealth, storageOk] = await Promise.all([
      config.repo.healthCheck().catch(() => ({ ok: false, pgvector: false })),
      config.storage.healthCheck().catch(() => false),
    ]);
    return {
      ok: dbHealth.ok && storageOk,
      db: dbHealth.ok,
      pgvector: dbHealth.pgvector,
      storage: storageOk,
      embeddings: config.embeddingProviderName || "none",
      wsClients: broadcaster.connectedCount(),
    };
  });

  // Auth: Register
  app.post("/api/auth/register", async (req, reply) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid registration data", issues: parsed.error.issues });
    }
    const input = parsed.data;
    const userCount = await config.repo.countUsers();

    if (!allowOpenRegistration && userCount > 0 && !input.inviteToken) {
      return reply.code(403).send({ error: "Registration requires an invite link on this server" });
    }

    const existing = await config.repo.findUserByEmail(input.email);
    if (existing) {
      return reply.code(409).send({ error: "An account with this email already exists" });
    }

    const passwordHash = await hashPassword(input.password);
    let handle = input.handle?.toLowerCase() || defaultHandle(input.email, input.name);
    // Ensure uniqueness on handle collision
    const baseHandle = handle;
    let user;
    try {
      user = await config.repo.createUser({
        email: input.email,
        name: input.name,
        handle,
        passwordHash,
        avatarColor: pickAvatarColor(input.email),
      });
    } catch {
      handle = `${baseHandle.slice(0, 20)}-${randomUUID().slice(0, 4)}`;
      user = await config.repo.createUser({
        email: input.email,
        name: input.name,
        handle,
        passwordHash,
        avatarColor: pickAvatarColor(input.email),
      });
    }

    let workspaceId: string;
    if (input.inviteToken) {
      workspaceId = await config.repo.acceptInvite(input.inviteToken, user.id);
    } else {
      const wsName = input.workspaceName || config.defaultWorkspaceName || "Team Workspace";
      const ws = await config.repo.createWorkspaceWithOwner({
        name: wsName,
        slug: slugify(wsName),
        ownerId: user.id,
      });
      workspaceId = ws.id;
    }

    const auth = await config.repo.getAuthContext(user.id, workspaceId);
    const jwt = await signJwt({ userId: user.id, workspaceId }, config.jwtSecret);
    setSessionCookie(reply, jwt);

    return reply.code(201).send({ token: jwt, auth });
  });

  // Auth: Login
  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid email or password format" });
    }
    const user = await config.repo.findUserByEmail(parsed.data.email);
    if (!user) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }
    const valid = await verifyPassword(parsed.data.password, user.password_hash);
    if (!valid) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }
    const auth = await config.repo.getAuthContext(user.id);
    if (!auth) {
      return reply.code(403).send({ error: "User does not belong to any workspace" });
    }
    const jwt = await signJwt({ userId: user.id, workspaceId: auth.workspaceId }, config.jwtSecret);
    setSessionCookie(reply, jwt);
    return { token: jwt, auth };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const workspaces = await config.repo.listUserWorkspaces(auth.userId);
    const currentWorkspace = await config.repo.getWorkspaceById(auth.workspaceId);
    return {
      auth,
      workspace: currentWorkspace,
      workspaces,
      publicUrl: config.publicUrl,
    };
  });

  // Workspaces & Settings
  app.get("/api/workspaces", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { workspaces: await config.repo.listUserWorkspaces(auth.userId) };
  });

  app.post("/api/workspaces", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const body = z.object({ name: z.string().trim().min(1).max(120) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid workspace name" });
    const ws = await config.repo.createWorkspaceWithOwner({
      name: body.data.name,
      slug: slugify(body.data.name),
      ownerId: auth.userId,
    });
    return reply.code(201).send({ workspace: ws });
  });

  app.patch("/api/workspaces/current", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role !== "owner" && auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin or owner role required" });
    }
    const parsed = WorkspaceSettingsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid workspace settings" });
    const workspace = await config.repo.updateWorkspaceSettings(auth.workspaceId, parsed.data);
    return { workspace };
  });

  app.get("/api/workspaces/members", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { members: await config.repo.listMembers(auth.workspaceId) };
  });

  app.patch("/api/workspaces/members/:userId", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role !== "owner" && auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin or owner role required" });
    }
    const params = z.object({ userId: z.string().uuid() }).safeParse(req.params);
    const body = z.object({ role: WorkspaceRoleSchema }).safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid input" });
    await config.repo.updateMemberRole(auth.workspaceId, params.data.userId, body.data.role);
    return { ok: true };
  });

  // Invites
  app.get("/api/workspaces/invites", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { invites: await config.repo.listInvites(auth.workspaceId) };
  });

  app.post("/api/workspaces/invites", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role !== "owner" && auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin or owner role required" });
    }
    const body = z
      .object({
        role: z.enum(["admin", "member", "viewer"]).default("member"),
        email: z.string().email().optional(),
        expiresInDays: z.number().int().min(1).max(30).default(7),
      })
      .safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "Invalid invite parameters" });
    const token = generateRandomToken(20);
    const expiresAt = new Date(Date.now() + body.data.expiresInDays * 24 * 60 * 60 * 1000);
    const invite = await config.repo.createInvite({
      workspaceId: auth.workspaceId,
      token,
      role: body.data.role,
      email: body.data.email,
      createdBy: auth.userId,
      expiresAt,
    });
    return reply.code(201).send({
      invite,
      inviteUrl: `${config.publicUrl.replace(/\/+$/, "")}/invite/${token}`,
    });
  });

  app.get("/api/invites/:token", async (req, reply) => {
    const { token } = req.params as { token: string };
    const invite = await config.repo.getInviteByToken(token);
    if (!invite || invite.accepted_at || invite.expires_at < new Date()) {
      return reply.code(404).send({ error: "Invite not found or expired" });
    }
    return {
      workspaceName: invite.workspace_name,
      workspaceSlug: invite.workspace_slug,
      role: invite.role,
      email: invite.email,
      expiresAt: invite.expires_at,
    };
  });

  app.post("/api/invites/:token/accept", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const { token } = req.params as { token: string };
    try {
      const workspaceId = await config.repo.acceptInvite(token, auth.userId);
      const updatedAuth = await config.repo.getAuthContext(auth.userId, workspaceId);
      const jwt = await signJwt({ userId: auth.userId, workspaceId }, config.jwtSecret);
      setSessionCookie(reply, jwt);
      return { ok: true, workspaceId, auth: updatedAuth };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  // API Tokens (PATs for CLI & MCP)
  app.get("/api/tokens", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { tokens: await config.repo.listApiTokens(auth.workspaceId, auth.userId) };
  });

  app.post("/api/tokens", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const body = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Token name required" });
    const { rawToken, prefix, tokenHash } = generateApiToken();
    const record = await config.repo.createApiToken({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      name: body.data.name,
      tokenPrefix: prefix,
      tokenHash,
    });
    return reply.code(201).send({
      token: record,
      rawToken,
    });
  });

  app.delete("/api/tokens/:id", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid token ID" });
    await config.repo.revokeApiToken(auth.workspaceId, auth.userId, params.data.id);
    return { ok: true };
  });

  // Ingest & Sessions
  app.post("/api/ingest/batch", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") {
      return reply.code(403).send({ error: "Viewers cannot ingest sessions" });
    }
    const parsed = IngestBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid ingest batch payload", issues: parsed.error.issues });
    }

    let rawObjectKey: string | undefined;
    if (parsed.data.rawTranscript) {
      const safeExt = parsed.data.session.externalId.replace(/[^a-zA-Z0-9._-]/g, "_");
      rawObjectKey = `sessions/${auth.workspaceId}/${safeExt}/raw.jsonl`;
      await config.storage.putObject(rawObjectKey, parsed.data.rawTranscript, "application/jsonl");
    }

    const res = await config.repo.ingestSessionBatch({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      input: parsed.data,
      rawObjectKey,
    });

    if (!res.skipped && res.session) {
      broadcaster.broadcast({
        type: "session.updated",
        workspaceId: auth.workspaceId,
        payload: res.session,
      });
      if (parsed.data.events.length > 0) {
        broadcaster.broadcast({
          type: "session.event",
          workspaceId: auth.workspaceId,
          sessionId: res.sessionId,
          payload: parsed.data.events,
        });
      }
    }

    return res;
  });

  app.get("/api/sessions", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const query = z
      .object({
        agentType: AgentTypeSchema.optional(),
        repo: z.string().optional(),
        status: SessionStatusSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid query" });
    const sessions = await config.repo.listSessions({
      workspaceId: auth.workspaceId,
      viewerUserId: auth.userId,
      ...query.data,
    });
    return { sessions };
  });

  app.get("/api/sessions/:id", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid session ID" });
    const session = await config.repo.getSessionById(auth.workspaceId, params.data.id, auth.userId);
    if (!session) return reply.code(404).send({ error: "Session not found" });
    return { session };
  });

  app.patch("/api/sessions/:id/share", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const body = z.object({ visibility: SessionVisibilitySchema }).safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid input" });
    const shareSlug =
      body.data.visibility === "public_link" ? generateRandomToken(12) : undefined;
    const updated = await config.repo.updateSessionShare({
      workspaceId: auth.workspaceId,
      sessionId: params.data.id,
      visibility: body.data.visibility,
      shareSlug,
    });
    if (!updated) return reply.code(404).send({ error: "Session not found" });
    return {
      session: updated,
      shareUrl: updated.share_slug
        ? `${config.publicUrl.replace(/\/+$/, "")}/share/${updated.share_slug}`
        : null,
    };
  });

  app.get("/api/share/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const session = await config.repo.getSessionByShareSlug(slug);
    if (!session) return reply.code(404).send({ error: "Shared session not found" });
    return { session };
  });

  app.post("/api/sessions/:id/comments", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot comment" });
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const body = CreateCommentSchema.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid comment" });

    const comment = await config.repo.addSessionComment({
      workspaceId: auth.workspaceId,
      sessionId: params.data.id,
      userId: auth.userId,
      eventSeq: body.data.eventSeq,
      bodyMarkdown: body.data.bodyMarkdown,
      isSteering: body.data.isSteering,
    });
    if (!comment) return reply.code(404).send({ error: "Session not found" });

    broadcaster.broadcast({
      type: "session.comment",
      workspaceId: auth.workspaceId,
      sessionId: params.data.id,
      payload: comment,
    });
    return reply.code(201).send({ comment });
  });

  // Search & Fetch
  app.get("/api/search", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const query = SearchQuerySchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid search query", issues: query.error.issues });
    const hits = await config.repo.searchWorkspace(auth.workspaceId, auth.userId, query.data);
    return { query: query.data.q, count: hits.length, hits };
  });

  app.get("/api/fetch", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const query = FetchEvidenceSchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid fetch parameters" });
    const evidence = await config.repo.fetchPassageEvidence(
      auth.workspaceId,
      auth.userId,
      query.data.passageId,
      query.data.contextEvents
    );
    if (!evidence) return reply.code(404).send({ error: "Passage not found" });
    return evidence;
  });

  // Multiplayer Agent Board
  app.get("/api/board/channels", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { channels: await config.repo.listChannels(auth.workspaceId) };
  });

  app.post("/api/board/channels", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot create channels" });
    const body = CreateChannelSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid channel payload", issues: body.error.issues });
    const channel = await config.repo.createChannel({
      workspaceId: auth.workspaceId,
      ...body.data,
    });
    return reply.code(201).send({ channel });
  });

  app.get("/api/board/channels/:slug/messages", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const { slug } = req.params as { slug: string };
    const limit = Number((req.query as Record<string, unknown>)?.limit ?? 60) || 60;
    const messages = await config.repo.listChannelMessages(auth.workspaceId, slug, limit);
    return { messages };
  });

  app.get("/api/board/messages/:id/replies", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid message ID" });
    return { replies: await config.repo.listThreadReplies(auth.workspaceId, params.data.id) };
  });

  app.post("/api/board/messages", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot post messages" });
    const body = BoardPostSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid board post", issues: body.error.issues });

    const message = await config.repo.postBoardMessage({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      ...body.data,
    });
    broadcaster.broadcast({
      type: "board.message",
      workspaceId: auth.workspaceId,
      channelSlug: body.data.channelSlug,
      payload: message,
    });
    return reply.code(201).send({ message });
  });

  app.get("/api/notifications", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return { notifications: await config.repo.listNotifications(auth.workspaceId, auth.userId) };
  });

  app.post("/api/notifications/read", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    await config.repo.markNotificationsRead(auth.workspaceId, auth.userId);
    return { ok: true };
  });

  // Analytics
  app.get("/api/analytics", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    return config.repo.getWorkspaceAnalytics(auth.workspaceId);
  });

  // Assets (MinIO S3 upload & authenticated download)
  app.post("/api/assets/upload", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot upload assets" });
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "No file uploaded" });
    const buf = await file.toBuffer();
    const safeName = file.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const objectKey = `attachments/${auth.workspaceId}/${randomUUID()}-${safeName}`;
    await config.storage.putObject(objectKey, buf, file.mimetype);
    const asset = await config.repo.recordUploadedAsset({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      objectKey,
      filename: file.filename,
      contentType: file.mimetype,
      sizeBytes: buf.byteLength,
    });
    return reply.code(201).send({
      asset,
      url: `/api/assets/${objectKey}`,
    });
  });

  app.get("/api/assets/*", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const key = (req.params as { "*": string })["*"];
    if (!key) return reply.code(400).send({ error: "Missing asset key" });
    // Enforce workspace isolation: object keys are scoped by workspaceId
    if (!key.includes(`/${auth.workspaceId}/`)) {
      return reply.code(403).send({ error: "Forbidden asset access" });
    }
    const obj = await config.storage.getObject(key);
    if (!obj) return reply.code(404).send({ error: "Asset not found" });
    reply.header("content-type", obj.contentType);
    return reply.send(Buffer.from(obj.body));
  });

  // Shared Agent Memory (persistent cross-agent context)
  app.get("/api/memories", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const query = z
      .object({
        repo: z.string().optional(),
        memoryType: MemoryTypeSchema.optional(),
        pinned: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => (v === undefined ? undefined : v === "true")),
        q: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid query" });
    const memories = await config.repo.listMemories({
      workspaceId: auth.workspaceId,
      ...query.data,
    });
    return { memories };
  });

  app.get("/api/memories/recall", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    const query = RecallMemorySchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid recall parameters" });
    return config.repo.recallContext(auth.workspaceId, auth.userId, query.data);
  });

  app.post("/api/memories", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot save memories" });
    const body = SaveMemorySchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid memory payload", issues: body.error.issues });

    const memory = await config.repo.saveMemory({
      workspaceId: auth.workspaceId,
      userId: auth.userId,
      input: body.data,
    });
    broadcaster.broadcast({
      type: "memory.updated",
      workspaceId: auth.workspaceId,
      payload: memory,
    });
    return reply.code(201).send({ memory });
  });

  app.patch("/api/memories/:id", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot edit memories" });
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const body = SaveMemorySchema.partial().safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid update" });
    const memory = await config.repo.updateMemory({
      workspaceId: auth.workspaceId,
      id: params.data.id,
      patch: body.data,
    });
    if (!memory) return reply.code(404).send({ error: "Memory not found" });
    broadcaster.broadcast({
      type: "memory.updated",
      workspaceId: auth.workspaceId,
      payload: memory,
    });
    return { memory };
  });

  app.delete("/api/memories/:id", async (req, reply) => {
    const auth = await requireAuth(req, reply);
    if (!auth) return;
    if (auth.role === "viewer") return reply.code(403).send({ error: "Viewers cannot delete memories" });
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid memory ID" });
    const deleted = await config.repo.deleteMemory(auth.workspaceId, params.data.id);
    if (!deleted) return reply.code(404).send({ error: "Memory not found" });
    broadcaster.broadcast({
      type: "memory.updated",
      workspaceId: auth.workspaceId,
      payload: { id: params.data.id, deleted: true },
    });
    return { ok: true };
  });

  // MCP Streamable HTTP endpoint (stateless per-request transport with Bearer PAT/JWT auth)
  app.all("/mcp", async (req, reply) => {
    const auth = await resolveAuthFromRequest(req, config.repo, config.jwtSecret);
    if (!auth) {
      return reply.code(401).send({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized: provide Bearer cc_pat_... token" },
        id: null,
      });
    }

    const backend: ClosedCrawlMcpBackend = {
      whoami: async () => ({ auth }),
      search: (args) =>
        config.repo.searchWorkspace(auth.workspaceId, auth.userId, {
          q: args.q,
          source: args.source ?? "all",
          repo: args.repo,
          agentType: args.agentType,
          author: args.author,
          limit: args.limit ?? 15,
        }),
      fetch: (args) =>
        config.repo.fetchPassageEvidence(
          auth.workspaceId,
          auth.userId,
          args.passageId,
          args.contextEvents ?? 4
        ),
      listSessions: (args) =>
        config.repo.listSessions({
          workspaceId: auth.workspaceId,
          viewerUserId: auth.userId,
          agentType: args.agentType,
          repo: args.repo,
          status: args.status,
          limit: args.limit ?? 25,
        }),
      listBoardChannels: () => config.repo.listChannels(auth.workspaceId),
      readBoard: (args) =>
        config.repo.listChannelMessages(auth.workspaceId, args.channelSlug, args.limit ?? 40),
      postBoard: async (args) => {
        const message = await config.repo.postBoardMessage({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          channelSlug: args.channelSlug,
          bodyMarkdown: args.bodyMarkdown,
          parentId: args.parentId,
          sessionId: args.sessionId,
          authorAgent: args.authorAgent || "mcp-agent",
        });
        broadcaster.broadcast({
          type: "board.message",
          workspaceId: auth.workspaceId,
          channelSlug: args.channelSlug,
          payload: message,
        });
        return message;
      },
      recordEvent: async (args) => {
        const res = await config.repo.ingestSessionBatch({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          input: {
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
                inputTokens: 0,
                outputTokens: 0,
              },
            ],
          },
        });
        if (!res.skipped && res.session) {
          broadcaster.broadcast({
            type: "session.updated",
            workspaceId: auth.workspaceId,
            payload: res.session,
          });
        }
        return res;
      },
      saveMemory: async (args) => {
        const memory = await config.repo.saveMemory({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          input: {
            memoryKey: args.memoryKey,
            repoName: args.repoName,
            memoryType: args.memoryType ?? "fact",
            title: args.title,
            contentMarkdown: args.contentMarkdown,
            tags: args.tags ?? [],
            sourceAgent: args.sourceAgent || "mcp-agent",
            sourceSessionId: args.sourceSessionId,
            pinned: args.pinned ?? false,
          },
        });
        broadcaster.broadcast({
          type: "memory.updated",
          workspaceId: auth.workspaceId,
          payload: memory,
        });
        return memory;
      },
      recallMemory: (args) =>
        config.repo.recallContext(auth.workspaceId, auth.userId, {
          repo: args.repo,
          q: args.q,
          memoryType: args.memoryType,
          limit: args.limit ?? 12,
        }),
      forgetMemory: async (args) => {
        const deleted = await config.repo.deleteMemory(auth.workspaceId, args.id);
        broadcaster.broadcast({
          type: "memory.updated",
          workspaceId: auth.workspaceId,
          payload: { id: args.id, deleted },
        });
        return { ok: deleted, id: args.id };
      },
    };

    const mcpServer = createClosedCrawlMcpServer(backend);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });

    await mcpServer.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  // WebSocket live stream
  app.get("/ws", { websocket: true }, async (socket, req) => {
    const auth = await resolveAuthFromRequest(req, config.repo, config.jwtSecret);
    if (!auth) {
      socket.close(4001, "Unauthorized");
      return;
    }
    const remove = broadcaster.addClient({
      socket,
      workspaceId: auth.workspaceId,
      userId: auth.userId,
    });
    socket.send(
      JSON.stringify({
        type: "connected",
        workspaceId: auth.workspaceId,
        userId: auth.userId,
      })
    );
    socket.on("close", remove);
    socket.on("error", remove);
  });

  return { app, broadcaster };
}

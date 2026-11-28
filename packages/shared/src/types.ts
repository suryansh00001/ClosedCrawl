import { z } from "zod";

export const AgentTypeSchema = z.enum([
  "claude-code",
  "codex",
  "cursor",
  "antigravity",
  "custom",
]);
export type AgentType = z.infer<typeof AgentTypeSchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const SessionStatusSchema = z.enum(["live", "paused", "completed", "error"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const SessionVisibilitySchema = z.enum(["team", "private", "public_link"]);
export type SessionVisibility = z.infer<typeof SessionVisibilitySchema>;

export const SessionEventRoleSchema = z.enum([
  "user",
  "assistant",
  "tool_use",
  "tool_result",
  "system",
  "note",
]);
export type SessionEventRole = z.infer<typeof SessionEventRoleSchema>;

export const SessionEventTypeSchema = z.enum([
  "message",
  "tool_call",
  "tool_result",
  "file_edit",
  "command",
  "error",
  "steering",
]);
export type SessionEventType = z.infer<typeof SessionEventTypeSchema>;

export const IngestEventSchema = z.object({
  seq: z.number().int().nonnegative(),
  role: SessionEventRoleSchema,
  eventType: SessionEventTypeSchema.default("message"),
  authorName: z.string().max(120).optional(),
  toolName: z.string().max(120).optional(),
  contentText: z.string().default(""),
  payloadJson: z.record(z.unknown()).optional(),
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  attachmentKey: z.string().max(500).optional(),
  createdAt: z.string().datetime({ offset: true }).optional(),
});
export type IngestEventInput = z.infer<typeof IngestEventSchema>;

export const IngestSessionMetadataSchema = z.object({
  externalId: z.string().min(1).max(255),
  agentType: AgentTypeSchema.default("custom"),
  title: z.string().max(300).optional(),
  summary: z.string().max(2000).optional(),
  repoName: z.string().max(255).optional(),
  repoRemote: z.string().max(500).optional(),
  branch: z.string().max(255).optional(),
  cwd: z.string().max(1000).optional(),
  machineName: z.string().max(255).optional(),
  status: SessionStatusSchema.optional(),
  visibility: SessionVisibilitySchema.optional(),
  startedAt: z.string().datetime({ offset: true }).optional(),
});
export type IngestSessionMetadata = z.infer<typeof IngestSessionMetadataSchema>;

export const IngestBatchSchema = z.object({
  session: IngestSessionMetadataSchema,
  events: z.array(IngestEventSchema).max(1000).default([]),
  rawTranscript: z.string().optional(),
  complete: z.boolean().optional(),
});
export type IngestBatchInput = z.infer<typeof IngestBatchSchema>;

export const SearchSourceSchema = z.enum(["all", "sessions", "board", "memories"]);
export type SearchSource = z.infer<typeof SearchSourceSchema>;

export const MemoryTypeSchema = z.enum([
  "decision",
  "convention",
  "architecture",
  "bugfix",
  "handoff",
  "fact",
]);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const SaveMemorySchema = z.object({
  id: z.string().uuid().optional(),
  memoryKey: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._:/-]+$/, "memoryKey must be alphanumeric with . _ : / -")
    .optional(),
  repoName: z.string().trim().max(255).optional(),
  memoryType: MemoryTypeSchema.default("fact"),
  title: z.string().trim().min(1).max(200),
  contentMarkdown: z.string().trim().min(1).max(16000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  sourceAgent: z.string().max(100).optional(),
  sourceSessionId: z.string().uuid().optional(),
  pinned: z.boolean().default(false),
});
export type SaveMemoryInput = z.infer<typeof SaveMemorySchema>;

export const RecallMemorySchema = z.object({
  repo: z.string().trim().max(255).optional(),
  q: z.string().trim().max(500).optional(),
  memoryType: MemoryTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
export type RecallMemoryInput = z.infer<typeof RecallMemorySchema>;

export const SearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(500),
  source: SearchSourceSchema.default("all"),
  repo: z.string().max(255).optional(),
  agentType: AgentTypeSchema.optional(),
  author: z.string().max(120).optional(),
  status: SessionStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});
export type SearchQueryInput = z.infer<typeof SearchQuerySchema>;

export const FetchEvidenceSchema = z.object({
  passageId: z.string().min(1),
  contextEvents: z.coerce.number().int().min(0).max(25).default(4),
});
export type FetchEvidenceInput = z.infer<typeof FetchEvidenceSchema>;

export const CreateChannelSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, "Channel slug must be lowercase alphanumeric with hyphens"),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(300).optional(),
});

export const BoardPostSchema = z.object({
  channelSlug: z.string().trim().min(1).max(60).default("general"),
  bodyMarkdown: z.string().trim().min(1).max(20000),
  parentId: z.string().uuid().optional(),
  sessionId: z.string().uuid().optional(),
  eventSeq: z.number().int().nonnegative().optional(),
  authorAgent: z.string().max(100).optional(),
  attachmentKeys: z.array(z.string().max(500)).max(10).default([]),
});

export const CreateCommentSchema = z.object({
  eventSeq: z.number().int().nonnegative().optional(),
  bodyMarkdown: z.string().trim().min(1).max(8000),
  isSteering: z.boolean().default(false),
});

export const WorkspaceSettingsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  redactSecrets: z.boolean().optional(),
  excludedPaths: z.array(z.string().max(255)).max(100).optional(),
  defaultVisibility: SessionVisibilitySchema.optional(),
});

export interface ParsedSessionTranscript {
  externalId: string;
  agentType: AgentType;
  title: string;
  repoName?: string;
  branch?: string;
  cwd?: string;
  startedAt?: string;
  events: IngestEventInput[];
}

export interface SearchHit {
  passageId: string;
  source: "session" | "board" | "memory";
  score: number;
  matchType: "hybrid" | "fts" | "vector" | "trigram";
  snippet: string;
  createdAt: string;
  session?: {
    id: string;
    title: string;
    agentType: AgentType;
    repoName: string | null;
    branch: string | null;
    authorName: string;
    status: SessionStatus;
    startSeq: number;
    endSeq: number;
  };
  board?: {
    id: string;
    channelSlug: string;
    authorName: string;
    authorAgent: string | null;
  };
  memory?: {
    id: string;
    title: string;
    memoryType: MemoryType;
    repoName: string | null;
    pinned: boolean;
    sourceAgent: string | null;
    tags: string[];
  };
}

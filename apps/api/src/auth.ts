import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { SignJWT, jwtVerify } from "jose";
import type { FastifyRequest } from "fastify";
import type { AuthContext } from "@closedcrawl/db";

const scryptAsync = promisify(scrypt);

export const SESSION_COOKIE_NAME = "cc_session";

const AVATAR_COLORS = [
  "#10b981",
  "#6366f1",
  "#06b6d4",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
];

export function pickAvatarColor(seed: string): string {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length]!;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function generateApiToken(): { rawToken: string; prefix: string; tokenHash: string } {
  const secret = randomBytes(24).toString("base64url");
  const rawToken = `cc_pat_${secret}`;
  const prefix = rawToken.slice(0, 14);
  const tokenHash = hashApiToken(rawToken);
  return { rawToken, prefix, tokenHash };
}

export function hashApiToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function generateRandomToken(byteLength = 18): string {
  return randomBytes(byteLength).toString("base64url");
}

export async function signJwt(
  payload: { userId: string; workspaceId: string },
  secret: string
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(key);
}

export async function verifyJwt(
  token: string,
  secret: string
): Promise<{ userId: string; workspaceId?: string } | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key);
    if (typeof payload.userId !== "string") return null;
    return {
      userId: payload.userId,
      workspaceId: typeof payload.workspaceId === "string" ? payload.workspaceId : undefined,
    };
  } catch {
    return null;
  }
}

export interface AuthResolverRepo {
  authenticateApiToken(tokenHash: string): Promise<AuthContext | null>;
  getAuthContext(userId: string, workspaceId?: string): Promise<AuthContext | null>;
}

export async function resolveAuthFromRequest(
  req: FastifyRequest,
  repo: AuthResolverRepo,
  jwtSecret: string
): Promise<AuthContext | null> {
  const authHeader = req.headers.authorization;
  let bearerToken: string | undefined;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    bearerToken = authHeader.slice(7).trim();
  }

  const queryToken =
    typeof (req.query as Record<string, unknown> | undefined)?.token === "string"
      ? String((req.query as Record<string, unknown>).token)
      : undefined;

  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  const candidate = bearerToken || queryToken || cookieToken;
  if (!candidate) return null;

  if (candidate.startsWith("cc_pat_")) {
    return repo.authenticateApiToken(hashApiToken(candidate));
  }

  const decoded = await verifyJwt(candidate, jwtSecret);
  if (!decoded) return null;
  const headerWs = req.headers["x-workspace-id"];
  const requestedWs = typeof headerWs === "string" && headerWs ? headerWs : decoded.workspaceId;
  return repo.getAuthContext(decoded.userId, requestedWs);
}

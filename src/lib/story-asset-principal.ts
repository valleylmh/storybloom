import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextRequest, NextResponse } from "next/server";
import type { TemporaryStoryAssetPrincipal } from "@/lib/temporary-story-asset-store";
import { getAuthenticatedUser } from "@/lib/supabase/server-auth";

export const STORY_ASSET_SESSION_COOKIE = "storybloom_asset_session";

const PRINCIPAL_VERSION = "v1";
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const PRINCIPAL_ID_PATTERN = /^v1_[a-f0-9]{64}$/;
const MINIMUM_SECRET_LENGTH = 32;
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export type StoryAssetRequestPrincipal = {
  principal: TemporaryStoryAssetPrincipal;
  anonymousPrincipal: TemporaryStoryAssetPrincipal;
  userPrincipal?: TemporaryStoryAssetPrincipal;
  createdAnonymousSession: boolean;
  anonymousSessionToken: string;
};

export class StoryAssetPrincipalConfigurationError extends Error {
  readonly code = "STORY_ASSET_PRINCIPAL_NOT_CONFIGURED";

  constructor() {
    super("Story asset principal signing is not configured.");
    this.name = "StoryAssetPrincipalConfigurationError";
  }
}

function readOrCreatePersistedDevSecret(): string {
  const cacheDir =
    process.env.STORYBLOOM_CACHE_DIR?.trim() ||
    path.join(process.cwd(), ".storybloom-cache");
  const secretPath = path.join(cacheDir, ".dev-principal-secret");

  try {
    const existing = fs.readFileSync(secretPath, "utf8").trim();
    if (existing.length >= MINIMUM_SECRET_LENGTH) {
      return existing;
    }
  } catch {
    // Secret file does not exist yet.
  }

  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(secretPath, `${generated}\n`, { mode: 0o600, flag: "wx" });
    return generated;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") {
      try {
        const existing = fs.readFileSync(secretPath, "utf8").trim();
        if (existing.length >= MINIMUM_SECRET_LENGTH) {
          return existing;
        }
      } catch {
        // Fall through to in-memory secret.
      }
    }
    return generated;
  }
}

function configuredPrincipalSecret() {
  const secret = process.env.STORYBLOOM_ASSET_PRINCIPAL_SECRET?.trim();
  if (secret && secret.length >= MINIMUM_SECRET_LENGTH) return secret;
  if (process.env.NODE_ENV === "development" && !secret) {
    // Development servers without a production signing key persist one secret
    // in the local cache directory so dev restarts do not invalidate 24h stories.
    const dev = globalThis as typeof globalThis & { storybloomDevSecret?: string };
    return dev.storybloomDevSecret ??= readOrCreatePersistedDevSecret();
  }
  return null;
}

export function isStoryAssetPrincipalConfigured() {
  return Boolean(configuredPrincipalSecret());
}

function requirePrincipalSecret() {
  const secret = configuredPrincipalSecret();
  if (!secret) throw new StoryAssetPrincipalConfigurationError();
  return secret;
}

function derivePrincipalId(type: "anonymous" | "user" | "download-ip", sourceId: string) {
  if (!sourceId || sourceId.length > 512) {
    throw new Error("Invalid story asset principal source.");
  }
  return `${PRINCIPAL_VERSION}_${crypto
    .createHmac("sha256", requirePrincipalSecret())
    .update(`${PRINCIPAL_VERSION}:${type}:${sourceId}`)
    .digest("hex")}`;
}

export function downloadNetworkId(ip: string) {
  return derivePrincipalId("download-ip", ip);
}

export function createAnonymousStoryAssetPrincipal(sessionToken: string) {
  if (!SESSION_TOKEN_PATTERN.test(sessionToken)) {
    throw new Error("Invalid anonymous story asset session.");
  }
  return {
    type: "anonymous" as const,
    id: derivePrincipalId("anonymous", sessionToken),
  } satisfies TemporaryStoryAssetPrincipal;
}

export function createUserStoryAssetPrincipal(userId: string) {
  const normalized = userId.trim();
  if (!normalized || normalized.length > 256) {
    throw new Error("Invalid user story asset principal.");
  }
  return {
    type: "user" as const,
    id: derivePrincipalId("user", normalized),
  } satisfies TemporaryStoryAssetPrincipal;
}

function readAnonymousSessionToken(request: NextRequest) {
  const token = request.cookies.get(STORY_ASSET_SESSION_COOKIE)?.value || "";
  return SESSION_TOKEN_PATTERN.test(token) ? token : null;
}

export async function resolveStoryAssetRequestPrincipal(
  request: NextRequest,
): Promise<StoryAssetRequestPrincipal> {
  let anonymousSessionToken = readAnonymousSessionToken(request);
  const createdAnonymousSession = !anonymousSessionToken;
  if (!anonymousSessionToken) {
    anonymousSessionToken = crypto.randomBytes(24).toString("base64url");
  }

  const anonymousPrincipal = createAnonymousStoryAssetPrincipal(
    anonymousSessionToken,
  );
  const user = await getAuthenticatedUser(request).catch(() => null);
  const userPrincipal = user
    ? createUserStoryAssetPrincipal(user.id)
    : undefined;

  return {
    principal: userPrincipal || anonymousPrincipal,
    anonymousPrincipal,
    ...(userPrincipal ? { userPrincipal } : {}),
    createdAnonymousSession,
    anonymousSessionToken,
  };
}

export function attachStoryAssetSessionCookie(
  response: NextResponse,
  resolved: Pick<
    StoryAssetRequestPrincipal,
    "createdAnonymousSession" | "anonymousSessionToken"
  >,
) {
  if (!resolved.createdAnonymousSession) return response;
  response.cookies.set({
    name: STORY_ASSET_SESSION_COOKIE,
    value: resolved.anonymousSessionToken,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}

export function isOpaqueStoryAssetPrincipalId(value: string) {
  return PRINCIPAL_ID_PATTERN.test(value);
}

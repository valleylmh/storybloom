import "server-only";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Redis } from "@upstash/redis";
import {
  canAccessGenerationResource,
  getGenerationPrincipalIds,
} from "@/lib/generation-authorization";
import type { StoryAssetRequestPrincipal } from "@/lib/story-asset-principal";
import { normalizeFamilyVoiceContentType } from "@/lib/family-voice";

export const TRIAL_VOICE_TTL_SECONDS = 2 * 60 * 60;
export const TRIAL_VOICE_MAX_BYTES = 750_000;
const TRIAL_VOICE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,96}$/;

export type CachedTrialVoiceSample = {
  contentType: "audio/wav" | "audio/mpeg";
  base64: string;
  sha256: string;
  generationPrincipalIds: string[];
  createdAt: string;
  expiresAt: number;
};

export class TrialVoiceSampleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TrialVoiceSampleError";
  }
}

function localSampleDirectory() {
  const root = process.env.STORYBLOOM_LOCAL_CACHE_DIR ||
    path.join(process.env.VERCEL ? os.tmpdir() : process.cwd(), ".storybloom-cache");
  return path.join(root, "trial-voice-samples");
}

let redisClient: Redis | null | undefined;
function getRedis() {
  if (redisClient !== undefined) return redisClient;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  redisClient = url && token ? new Redis({ url, token }) : null;
  return redisClient;
}

function redisKey(token: string) {
  return `storybloom:trial-voice:${token}`;
}

function localFilePath(token: string) {
  return path.join(localSampleDirectory(), `${token}.json`);
}

function isLive(entry: CachedTrialVoiceSample | null | undefined): entry is CachedTrialVoiceSample {
  return Boolean(entry && entry.expiresAt > Date.now() && entry.base64 && entry.sha256);
}

function isWavBytes(bytes: Buffer) {
  return (
    bytes.length >= 44 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

function isMp3Bytes(bytes: Buffer) {
  return (
    bytes.length >= 4 &&
    (bytes.subarray(0, 3).toString("ascii") === "ID3" ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  );
}

export function validateTrialVoiceUpload(bytes: Buffer, rawMimeType: string) {
  if (!bytes.length) {
    throw new TrialVoiceSampleError("录音内容为空，请重新录制或选择音频文件。", 400);
  }
  if (bytes.length > TRIAL_VOICE_MAX_BYTES) {
    throw new TrialVoiceSampleError(
      "临时试听音频需压缩到 750 KB 以内（建议 10~20 秒），请缩短后重试。",
      413,
    );
  }
  const normalized = normalizeFamilyVoiceContentType(rawMimeType);
  if (normalized === "audio/wav" || isWavBytes(bytes)) {
    if (!isWavBytes(bytes)) {
      throw new TrialVoiceSampleError("WAV 音频格式无效，请重新录制。", 415);
    }
    return { contentType: "audio/wav" as const };
  }
  if (normalized === "audio/mpeg" || isMp3Bytes(bytes)) {
    if (!isMp3Bytes(bytes)) {
      throw new TrialVoiceSampleError("MP3 音频格式无效，请换一个音频文件。", 415);
    }
    return { contentType: "audio/mpeg" as const };
  }
  throw new TrialVoiceSampleError("仅支持 WAV 或 MP3 格式的录音样本。", 415);
}

async function removeLocalEntry(token: string) {
  await fs.rm(localFilePath(token), { force: true });
}

async function sweepExpiredLocalEntries() {
  const names = await fs.readdir(localSampleDirectory()).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        const token = name.slice(0, -5);
        try {
          const raw = await fs.readFile(path.join(localSampleDirectory(), name), "utf8");
          const parsed = JSON.parse(raw) as CachedTrialVoiceSample;
          if (!isLive(parsed)) await removeLocalEntry(token);
        } catch {
          await removeLocalEntry(token);
        }
      }),
  );
}

export async function cacheTrialVoiceSample(input: {
  bytes: Buffer;
  contentType: "audio/wav" | "audio/mpeg";
  actor: Pick<StoryAssetRequestPrincipal, "anonymousPrincipal" | "userPrincipal">;
}) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  const entry: CachedTrialVoiceSample = {
    contentType: input.contentType,
    base64: input.bytes.toString("base64"),
    sha256: crypto.createHash("sha256").update(input.bytes).digest("hex"),
    generationPrincipalIds: getGenerationPrincipalIds(input.actor),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + TRIAL_VOICE_TTL_SECONDS * 1000,
  };

  const redis = getRedis();
  if (redis) {
    await redis.set(redisKey(token), entry, { ex: TRIAL_VOICE_TTL_SECONDS });
    return { token, expiresAt: entry.expiresAt };
  }

  await fs.mkdir(localSampleDirectory(), { recursive: true });
  await sweepExpiredLocalEntries();
  const target = localFilePath(token);
  const temp = `${target}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(temp, JSON.stringify(entry), "utf8");
  await fs.rename(temp, target);
  return { token, expiresAt: entry.expiresAt };
}

export async function getCachedTrialVoiceSample(
  token: string,
  actor: Pick<StoryAssetRequestPrincipal, "anonymousPrincipal" | "userPrincipal">,
): Promise<CachedTrialVoiceSample | null> {
  if (!TRIAL_VOICE_TOKEN_PATTERN.test(token)) return null;

  // Another process may have removed the sample. Always read the authoritative copy.
  const redis = getRedis();
  let entry: CachedTrialVoiceSample | null;
  if (redis) {
    entry = await redis.get<CachedTrialVoiceSample>(redisKey(token));
  } else {
    try {
      entry = JSON.parse(await fs.readFile(localFilePath(token), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!isLive(entry)) await removeLocalEntry(token);
  }
  return isLive(entry) && canAccessGenerationResource(entry, actor) ? entry : null;
}

export async function deleteCachedTrialVoiceSample(
  token: string,
  actor: Pick<StoryAssetRequestPrincipal, "anonymousPrincipal" | "userPrincipal">,
) {
  if (!TRIAL_VOICE_TOKEN_PATTERN.test(token)) return false;
  const existing = await getCachedTrialVoiceSample(token, actor);
  if (!existing) return false;
  const redis = getRedis();
  if (redis) return (await redis.del(redisKey(token))) === 1;
  await removeLocalEntry(token);
  return true;
}

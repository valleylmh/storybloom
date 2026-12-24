import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { resolveRedisConfiguration } from "./redis-configuration";
import type { ImageProvider } from "@/types";

const windowMs = 30 * 60_000;
const samples = 8;
type Sample = { at: number; ms: number; timeout: boolean };
const local = new Map<string, Sample[]>();
let redis: Redis | undefined;

function store() {
  const config = resolveRedisConfiguration();
  if (config.status !== "ready") return null;
  return redis ??= new Redis({
    url: config.url, token: config.token, retry: { retries: 0 },
    signal: () => AbortSignal.timeout(800),
  });
}

function key(provider: ImageProvider, model: string) {
  const hash = createHash("sha256").update(model).digest("hex");
  return `storybloom:art-speed:v1:${process.env.VERCEL_ENV || process.env.NODE_ENV}:${provider}:${hash}`;
}

// Timing only. Never store prompts, image data, request IDs or user identifiers.
export async function recordIllustrationTime(provider: ImageProvider, model: string, ms: number, timeout = false) {
  const id = key(provider, model);
  const sample = { at: Date.now(), ms, timeout };
  local.set(id, [sample, ...(local.get(id) ?? [])].slice(0, samples));
  try {
    const client = store();
    if (client) await client.multi().lpush(id, sample).ltrim(id, 0, samples - 1)
      .expire(id, windowMs / 1000).exec();
  } catch {
    // Statistics must never turn a successful paid render into a failed page.
  }
}

export async function slowIllustrationProvider(pool: ImageProvider[], modelFor: (p: ImageProvider) => string) {
  const ids = pool.map(p => key(p, modelFor(p)));
  let history = ids.map(id => local.get(id) ?? []);
  try {
    const client = store();
    if (client) {
      const pipeline = client.pipeline();
      for (const id of ids) pipeline.lrange(id, 0, samples - 1);
      history = await pipeline.exec<Sample[][]>();
    }
  } catch {
    // Use local measurements if shared metrics are temporarily unavailable.
  }
  const now = Date.now();
  const stats = history.map((values, i) => {
    const recent = values.filter(v => v && v.at > now - windowMs && Number.isFinite(v.ms));
    const ok = recent.filter(v => !v.timeout);
    const mean = ok.reduce((sum, v) => sum + v.ms, 0) / Math.max(1, ok.length);
    return { provider: pool[i], mean, ok, timedOut: recent[0]?.timeout && recent[0].at > now - 300_000 };
  });
  // Keep at least three primary routes. A fresh timeout temporarily demotes
  // the lane. Otherwise require two slow successes relative to its peers.
  const times = stats.filter(s => s.ok.length).map(s => s.mean).sort((a,b) => a-b);
  const baseline = times[Math.floor((times.length-1)/2)];
  return stats.sort((a,b) => b.mean - a.mean).find(s => s.timedOut)?.provider ??
    stats.find(s => times.length >= 3 && s.ok.length >= 2 &&
      s.ok.slice(0,2).every(v => v.ms > Math.max(45_000, baseline * 2)))?.provider;
}

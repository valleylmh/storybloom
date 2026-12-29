import { Redis } from "@upstash/redis";

const hour = 3600000;
const day = 24 * hour;
export const windowMs = 5 * hour;
export const nextMidnight = (now: number) => Math.floor((now + 8 * hour) / day + 1) * day - 8 * hour;

type Ledger = { recent: Record<string, number>; today: readonly string[]; midnight: number };

// Each book occupies at most one slot per window, regardless of format or locale.
export function decideDownload(previous: Ledger | null, id: string, now: number) {
  const midnight = nextMidnight(now);
  const today = previous?.midnight === midnight ? previous.today : [];
  const recent = Object.fromEntries(Object.entries(previous?.recent ?? {})
    .filter(([, time]) => time + windowMs > now));
  const times = Object.values(recent);
  // A same-day re-export is always free, even after five other new books.
  if (today.includes(id)) {
    return { allowed: true, repeat: true, ledger: { recent, today, midnight } } as const;
  }
  if (today.length >= 10) {
    const retryAt = times.length >= 5 && !Object.hasOwn(recent, id)
      ? Math.max(midnight, Math.min(...times) + windowMs) : midnight;
    return { allowed: false, reason: "daily", retryAt } as const;
  }
  if (!Object.hasOwn(recent, id) && times.length >= 5) {
    return { allowed: false, reason: "rolling", retryAt: Math.min(...times) + windowMs } as const;
  }
  recent[id] ??= now;
  return { allowed: true, repeat: false, ledger: { recent, today: [...today, id], midnight } } as const;
}

let client: Redis | undefined;
export function libraryRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return client ??= new Redis({ url, token, automaticDeserialization: false });
}

const local = new Map<string, Ledger>();
// Compare and set on Redis, not a read followed by an unconditional write.
// The version prefix also prevents automatic JSON decoding by REST clients.
export const quotaCas = `
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', 86400)
return 1`;

export async function claimDownload(principal: string, id: string, redis = libraryRedis()) {
  const key = "storybloom:library-download:v1:" + principal;
  if (!redis) {
    if (process.env.NODE_ENV === "production") throw Error("download store unavailable");
    const decision = decideDownload(local.get(key) ?? null, id, Date.now());
    if (decision.allowed) local.set(key, decision.ledger);
    return decision;
  }
  for (let i = 0; i < 8; i++) {
    const raw = await redis.get<string>(key) ?? "";
    const decision = decideDownload(raw ? JSON.parse(raw.slice(3)) : null, id, Date.now());
    if (!decision.allowed) return decision;
    const next = "v1:" + JSON.stringify(decision.ledger);
    if (raw === next || Number(await redis.eval(quotaCas, [key], [raw, next])) === 1) return decision;
  }
  throw Error("download store busy");
}

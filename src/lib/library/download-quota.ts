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

type Scope = "device" | "ip";
type History = Record<string, number>;
const caps = { device: [8, 15], ip: [20, 40] } as const;

export function checkScope(scope: Scope, history: History, id: string, now: number) {
  const active = Object.fromEntries(Object.entries(history).filter(([, t]) => t + day > now));
  if (Object.hasOwn(active, id)) return { allowed: true, active } as const;
  const [short, long] = caps[scope];
  const times = Object.values(active).sort((a, b) => a - b);
  const recent = times.filter(t => t + windowMs > now);
  const untilDay = times.length >= long ? times[0] + day : 0;
  const untilShort = recent.length >= short ? recent[0] + windowMs : 0;
  if (untilDay || untilShort) return {
    allowed: false, scope, reason: untilDay ? "day24" : "rolling", retryAt: Math.max(untilDay, untilShort),
  } as const;
  active[id] ??= now;
  return { allowed: true, active } as const;
}

type Subject = { principal: string; device: string; network?: string; signedIn: boolean };
const local = new Map<string, string>();

// Validate every snapshot before writing any ledger. Concurrent account switches
// and multiple browsers on the same IP must not partially consume another quota.
export const quotaCas = `
local n = #KEYS
for i = 1,n do
  if (redis.call('GET', KEYS[i]) or '') ~= ARGV[i] then return 0 end
end
for i = 1,n do
  if ARGV[i] ~= ARGV[n+i] then redis.call('SET', KEYS[i], ARGV[n+i], 'EX', 86400) end
end
return 1`;

export async function claimDownload(subject: Subject, id: string, redis = libraryRedis()) {
  if (!redis && process.env.NODE_ENV === "production") throw Error("download store unavailable");
  const scopes: Scope[] = subject.network ? ["device", "ip"] : ["device"];
  const keys = [subject.principal, "device:" + subject.device];
  if (subject.network) keys.push("ip:" + subject.network);
  const names = keys.map(key => "storybloom:library-download:v1:" + key);
  for (let attempt = 0; attempt < 10; attempt++) {
    const values = redis ? await redis.mget<(string | null)[]>(...names) : names.map(k => local.get(k));
    const raw = values.map(value => value ?? "");
    const now = Date.now();
    const primary = decideDownload(raw[0] ? JSON.parse(raw[0].slice(3)) : null, id, now);
    if (!primary.allowed) return { ...primary, scope: subject.signedIn ? "account" : "anonymous" };
    // Already authorized by this principal today: do not debit a new IP or device.
    if (primary.repeat) return { allowed: true, repeat: true, suspicious: false } as const;
    const next = ["v1:" + JSON.stringify(primary.ledger)];
    let suspicious = false;
    for (const [i, scope] of scopes.entries()) {
      const value = raw[i + 1];
      const result = checkScope(scope, value ? JSON.parse(value.slice(3)) : {}, id, now);
      if (!result.allowed) return result;
      if (scope === "ip") {
        suspicious = Object.values(result.active).filter(t => t + windowMs > now).length > 10;
      }
      next.push("v1:" + JSON.stringify(result.active));
    }
    if (redis) {
      if (Number(await redis.eval(quotaCas, names, [...raw, ...next])) !== 1) continue;
    } else {
      names.forEach((name, i) => local.set(name, next[i]));
    }
    return { allowed: true, repeat: false, suspicious } as const;
  }
  throw Error("download store busy");
}

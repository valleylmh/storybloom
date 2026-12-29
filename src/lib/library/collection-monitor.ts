import { mediaSignal } from "./media-protection";
import { createHmac } from "node:crypto";
import { libraryRedis } from "./download-quota";

type Signal = { kind: "book" | "image" | "audio"; resource: string; book?: string };
export function collectionSignal(request: Request, response: Response): Signal | null {
  if (request.method !== "GET" || ![200, 206].includes(response.status)) return null;
  const path = new URL(request.url).pathname;
  const media = mediaSignal(path);
  if (media) return media;
  if (request.headers.has("rsc") || request.headers.has("next-router-prefetch") ||
      request.headers.get("purpose") === "prefetch" ||
      !response.headers.get("content-type")?.includes("text/html")) return null;
  const detail = /^\/(?:en\/)?library\/(?!topics\/|my-books\/)([\w-]+\/[\w-]+)$/.exec(path);
  return detail ? { kind: "book", resource: detail[1] } : null;
}

// A rejected request never extends the cooldown. Previously admitted objects
// stay playable (including seeks, repeated Range requests and retries).
export const monitorScript = `
local now = tonumber(ARGV[1])
local base = KEYS[1]
local member = ARGV[3]
local kind = ARGV[2]
local alerts = {}
local function trim(key, ttl)
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now-ttl)
end
local function record(key, value, ttl, cap)
  redis.call('ZADD', key, now, value)
  redis.call('ZREMRANGEBYRANK', key, 0, -cap-1)
  redis.call('PEXPIRE', key, ttl)
end
local function observe(name, value, ttl, cap)
  local key = base .. ':' .. name
  trim(key, ttl)
  record(key, value, ttl, cap+1)
  if redis.call('ZCARD', key) > cap and redis.call('SET',key..':alert','1','PX',ttl,'NX') then
    table.insert(alerts,name)
  end
end
if kind == 'book' then
  observe('pages1h',member,3600000,50)
  return {0,unpack(alerts)}
end
local prefix = base .. ':rate:' .. kind
local hour = prefix .. ':hour'
local burst = prefix .. ':burst'
local short = kind == 'audio' and 30 or 300
local long = kind == 'audio' and 100 or 500
trim(hour,3600000)
trim(burst,600000)
if redis.call('ZSCORE',hour,member) then
  return {0}
end
local function wait(key, ttl, cap)
  if redis.call('ZCARD',key) < cap then return 0 end
  local first = redis.call('ZRANGE',key,0,0,'WITHSCORES')
  return tonumber(first[2]) + ttl - now
end
local delay = math.max(wait(hour,3600000,long),wait(burst,600000,short))
if delay > 0 then
  if redis.call('SET',prefix..':alert','1','PX',delay,'NX') then
    table.insert(alerts,kind..'_limited')
  end
  return {math.ceil(delay/1000),unpack(alerts)}
end
record(hour,member,3600000,long)
record(burst,member,600000,short)
if kind == 'image' then observe('innerBooks10m',ARGV[4],600000,20) end
return {0,unpack(alerts)}`;

async function count(event: Signal, ip: string) {
  const secret = process.env.LIBRARY_MONITOR_SECRET || process.env.STORYBLOOM_ASSET_PRINCIPAL_SECRET;
  if (!secret || secret.length < 32) return 0;
  const redis = libraryRedis();
  if (!redis) return 0;
  const digest = (value: string) => createHmac("sha256", secret).update("library-monitor:" + value).digest("hex");
  const source = digest(ip);
  const [seconds,...alerts] = await redis.eval<(string | number)[], [number, ...string[]]>(
    monitorScript, ["storybloom:collection:v1:{" + source + "}"],
    [Date.now(), event.kind, digest(event.resource), event.book ? digest(event.book) : ""],
  );
  for (const threshold of alerts) {
    console.warn("[library] possible bulk collection", { threshold, source: source.slice(0, 12) });
  }
  return Number(seconds);
}

export async function limitMedia(path: string, ip: string) {
  const event = mediaSignal(path);
  if (!event || !ip || ip.length > 64 || path.length > 512) return 0;
  return count(event, ip);
}

export async function observeCollection(request: Request, response: Response) {
  try {
    const event = collectionSignal(request, response);
    const ip = request.headers.get("cf-connecting-ip");
    if (event?.kind === "book" && ip) await count(event, ip);
  } catch {
    console.warn("[library] collection monitor unavailable");
  }
}

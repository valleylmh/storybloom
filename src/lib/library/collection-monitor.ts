import { createHmac } from "node:crypto";
import { libraryRedis } from "./download-quota";

type Signal = { kind: "book" | "image" | "audio"; resource: string; book?: string };
export function collectionSignal(request: Request, response: Response): Signal | null {
  if (request.method !== "GET" || ![200, 206].includes(response.status)) return null;
  const path = new URL(request.url).pathname;
  if (/^\/library-audio\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}\.mp3$/i.test(path)) {
    return { kind: "audio", resource: path };
  }
  const media = /^\/library\/([\w-]+\/[\w-]+)\/([\w.-]+)\.(mp3|webp|jpg|jpeg|avif|png)$/i.exec(path);
  if (media) {
    if (media[3].toLowerCase() === "mp3") return { kind: "audio", resource: path };
    // Catalog tiles load page one or cover art for many books at once.
    if (!/^\d+$/.test(media[2]) || Number(media[2]) < 2) return null;
    return { kind: "image", resource: path, book: media[1] };
  }
  if (request.headers.has("rsc") || request.headers.has("next-router-prefetch") ||
      request.headers.get("purpose") === "prefetch" ||
      !response.headers.get("content-type")?.includes("text/html")) return null;
  const detail = /^\/(?:en\/)?library\/(?!topics\/|my-books\/)([\w-]+\/[\w-]+)$/.exec(path);
  return detail ? { kind: "book", resource: detail[1] } : null;
}

// One atomic call per eligible response. Bound cardinality, deduplicate Range
// requests and suppress duplicate alerts for each threshold and source.
export const monitorScript = `
local now = tonumber(ARGV[1])
local alerts = {}
local function check(kind, member, ttl, limit)
  local key = KEYS[1] .. ':' .. kind
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now-ttl)
  redis.call('ZADD', key, now, member)
  redis.call('ZREMRANGEBYRANK', key, 0, -limit-2)
  redis.call('PEXPIRE', key, ttl)
  if redis.call('ZCARD', key) > limit and redis.call('SET',key..':alert','1','PX',ttl,'NX') then
    table.insert(alerts,kind)
  end
end
if ARGV[2] == 'image' then
  check('images1h',ARGV[3],3600000,500)
  check('innerBooks10m',ARGV[4],600000,20)
elseif ARGV[2] == 'audio' then
  check('audio1h',ARGV[3],3600000,100)
  check('audio10m',ARGV[3],600000,30)
else
  check('pages1h',ARGV[3],3600000,50)
end
return alerts`;

export async function observeCollection(request: Request, response: Response) {
  try {
    const event = collectionSignal(request, response);
    const ip = request.headers.get("cf-connecting-ip");
    const secret = process.env.LIBRARY_MONITOR_SECRET || process.env.STORYBLOOM_ASSET_PRINCIPAL_SECRET;
    if (!event || !ip || !secret || secret.length < 32) return;
    const redis = libraryRedis();
    if (!redis) return;
    const digest = (value: string) => createHmac("sha256", secret).update("library-monitor:" + value).digest("hex");
    const source = digest(ip);
    const alerts = await redis.eval<(string | number)[], string[]>(
      monitorScript, ["storybloom:collection:v1:{" + source + "}"],
      [Date.now(), event.kind, digest(event.resource), event.book ? digest(event.book) : ""],
    );
    for (const threshold of alerts) {
      console.warn("[library] possible bulk collection", { threshold, source: source.slice(0, 12) });
    }
  } catch {
    // Telemetry never changes the delivered response or opens a challenge.
    console.warn("[library] collection monitor unavailable");
  }
}

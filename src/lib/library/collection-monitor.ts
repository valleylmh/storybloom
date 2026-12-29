import { mediaSignal } from "./media-protection";
import { createHmac } from "node:crypto";
import type { Access, admit } from "./collection-window";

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

type Decision = ReturnType<typeof admit>;
export type CollectionBinding = {
  idFromName(name: string): unknown;
  get(id: unknown): { check(event: Access): Promise<Decision> };
};

// Never cache promises or binding objects across Worker request contexts.
const recent = new Map<string, { until: number; denied: boolean }>();
const cacheLimit = 2048;
async function count(event: Signal, ip: string, binding: CollectionBinding) {
  const secret = process.env.LIBRARY_MONITOR_SECRET || process.env.STORYBLOOM_ASSET_PRINCIPAL_SECRET;
  if (!secret || secret.length < 32) throw Error("missing collection secret");
  const digest = (value: string) => createHmac("sha256", secret).update("library-monitor:" + value).digest("hex");
  const source = digest(ip);
  const id = digest(event.resource);
  const key = source + ":" + event.kind + ":" + id;
  const now = Date.now();
  const hit = recent.get(key);
  if (hit && hit.until > now) return hit.denied ? Math.ceil((hit.until - now) / 1000) : 0;
  const result = await binding.get(binding.idFromName(source)).check({
    kind: event.kind, id, book: event.book ? digest(event.book) : undefined,
  });
  for (const threshold of result.alerts) {
    console.warn("[library] possible bulk collection", { threshold, source: source.slice(0, 12) });
  }
  if (event.kind !== "book") {
    const ttl = event.kind === "image" ? 60_000 : 300_000;
    if (recent.size >= cacheLimit) recent.delete(recent.keys().next().value!);
    recent.set(key, { until: Math.min(now + ttl, result.validUntil), denied: result.retryAt > now });
  }
  return Math.max(0, Math.ceil((result.retryAt - now) / 1000));
}

export async function limitMedia(path: string, ip: string, binding: CollectionBinding) {
  const event = mediaSignal(path);
  if (!event || !ip || ip.length > 64 || path.length > 512) return 0;
  return count(event, ip, binding);
}

export async function observeCollection(request: Request, response: Response, binding: CollectionBinding) {
  try {
    const event = collectionSignal(request, response);
    const ip = request.headers.get("cf-connecting-ip");
    if (event?.kind === "book" && ip) await count(event, ip, binding);
  } catch {
    console.warn("[library] collection monitor unavailable");
  }
}

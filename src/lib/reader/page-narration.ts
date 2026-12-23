import { getBrowserNarrationSegments, type BrowserNarrationMode } from "@/lib/browser-narration";
import {
  createNarrationCacheKey, deleteCachedNarrationAudio,
  getCachedNarrationAudio, setCachedNarrationAudio,
} from "@/lib/client-audio-cache";
import { narrationForPage } from "@/lib/story-edition";
import type { StoryPage } from "@/types";

const LIBRARY_MODEL = "qwen-audio-3.0-tts-plus";
const MAX_READY = 24;

function pageCount(value?: string) {
  return value && /^\d+$/.test(value) ? Math.min(Number(value), 20) : 2;
}

export const openingPages = pageCount(process.env.NEXT_PUBLIC_STORY_AUDIO_PREFETCH_PAGES);
const lookahead = pageCount(process.env.NEXT_PUBLIC_STORY_AUDIO_LOOKAHEAD_PAGES);

export function defaultNarrationMode(language?: string) {
  return language === "en" || language === "en-zh" ? "en" : "zh";
}

export class AudioRequestTimeoutError extends Error {
  constructor() { super("云端朗读准备超时，请重试。"); }
}

export class PageAudioError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export type PageAudio = {
  audioUrl: string;
  cacheKey: string;
  model?: string;
  cached?: boolean;
  expires: number;
};

type Voice = { familyCharacterId: string; familyVoiceRevision?: string; accessToken: string }
  | { voiceSampleToken: string };

type Options = {
  storyId: string;
  pages: StoryPage[];
  mode: BrowserNarrationMode;
  signal: AbortSignal;
  voice?: Voice | null;
  library?: boolean;
  fetchImpl?: typeof fetch;
};

type Pending = {
  controller: AbortController;
  consumers: Set<AbortSignal>;
  promise: Promise<PageAudio>;
};

function store() {
  return { ready: new Map<string, PageAudio>(), pending: new Map<string, Pending>() };
}

const standard = store();

export function clearPageNarrationMemory() {
  for (const task of standard.pending.values()) task.controller.abort();
  standard.pending.clear();
  standard.ready.clear();
}

function expiration(entry: { signedUrlExpiresAt?: string; updatedAt: number }) {
  return entry.signedUrlExpiresAt
    ? Date.parse(entry.signedUrlExpiresAt) - 60_000
    : entry.updatedAt + 7 * 86400_000;
}

// Make signed URLs playable without a second network round trip.
// Keep the original URL as a streaming fallback for hosts that disallow CORS.
async function downloadAudio(url: string, signal: AbortSignal) {
  if (url.startsWith("data:") || typeof FileReader === "undefined") return url;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 6000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return url;
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith("audio/")) return url;
    return await new Promise<string>(resolve => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : url);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

export function createPageNarration(options: Options) {
  const { pages, storyId, signal, mode, voice, library } = options;
  // Private samples and credentials never enter the shared maps or IndexedDB.
  const cache = voice ? store() : standard;
  if (voice) signal.addEventListener("abort", () => cache.ready.clear(), { once: true });
  const model = library && !voice ? LIBRARY_MODEL : undefined;
  const texts = pages.map(page => library
    ? getBrowserNarrationSegments([page], mode).map(s => s.text).join("\n\n")
    : narrationForPage(page, mode)?.trim() || "");
  // Do not include the book-wide edit revision: a rewrite only invalidates that page.
  const keys = texts.map((text, i) => JSON.stringify([storyId, i, mode, model, text]));
  let through = -1;

  function ready(i: number) {
    if (signal.aborted) return undefined;
    const entry = cache.ready.get(keys[i]);
    if (entry && entry.expires > Date.now()) return entry;
    cache.ready.delete(keys[i]);
    return undefined;
  }

  async function load(i: number, controller: AbortController): Promise<PageAudio> {
    const requestSignal = controller.signal;
    const timer = setTimeout(() => controller.abort(new AudioRequestTimeoutError()), 45_000);
    const text = texts[i];
    const pageId = storyId + ":" + i;
    try {
      const { key, textHash } = voice ? { key: "", textHash: "" }
        : await createNarrationCacheKey(pageId, mode, model ?? "standard-v1", text);
      requestSignal.throwIfAborted();
      const cached = key ? await getCachedNarrationAudio(key) : null;
      requestSignal.throwIfAborted();
      let result: PageAudio;
      if (cached && expiration(cached) > Date.now() && (!model || cached.model === model)) {
        result = { audioUrl: cached.audioUrl, cacheKey: key, model: cached.model, cached: true, expires: expiration(cached) };
      } else {
        const family = voice && "familyCharacterId" in voice ? voice : null;
        const response = await (options.fetchImpl ?? fetch)("/api/audio", {
          method: "POST", cache: "no-store", signal: requestSignal,
          headers: {
            "Content-Type": "application/json",
            ...(family ? { Authorization: "Bearer " + family.accessToken } : {}),
          },
          body: JSON.stringify({
            text, mode, sampleRate: 24000, model,
            familyCharacterId: family?.familyCharacterId,
            familyVoiceRevision: family?.familyVoiceRevision,
            voiceSampleToken: voice && "voiceSampleToken" in voice ? voice.voiceSampleToken : undefined,
          }),
        });
        const data = await response.json().catch(() => null);
        requestSignal.throwIfAborted();
        if (!response.ok || typeof data?.audioUrl !== "string" || !data.audioUrl || (model && data.model !== model)) {
          throw new PageAudioError(response.status, data?.error || "朗读暂时不可用，请重试。");
        }
        const updatedAt = Date.now();
        result = {
          audioUrl: data.audioUrl, model: data.model, cached: data.cached, cacheKey: key,
          expires: expiration({ updatedAt, signedUrlExpiresAt: data.signedUrlExpiresAt }),
        };
        if (key && (data.signedUrlExpiresAt || data.audioUrl.startsWith("data:audio/"))) {
          void setCachedNarrationAudio({
            key, storyId: pageId, mode, textHash, updatedAt, voice: "configured",
            audioUrl: data.audioUrl, model: data.model, bytes: data.bytes, format: data.format,
            signedUrlExpiresAt: data.signedUrlExpiresAt,
          });
        }
      }
      result.audioUrl = await downloadAudio(result.audioUrl, requestSignal);
      requestSignal.throwIfAborted();
      cache.ready.set(keys[i], result);
      if (cache.ready.size > MAX_READY) cache.ready.delete(cache.ready.keys().next().value!);
      return result;
    } catch (error) {
      if (requestSignal.aborted) throw requestSignal.reason;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function request(i: number): Promise<PageAudio> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (!texts[i]) return Promise.reject(new Error("当前页面没有可朗读文本。"));
    const hit = ready(i);
    if (hit) return Promise.resolve(hit);
    const key = keys[i];
    let task = cache.pending.get(key);
    if (!task || task.controller.signal.aborted) {
      const controller = new AbortController();
      const promise = load(i, controller).finally(() => {
        if (cache.pending.get(key)?.controller === controller) cache.pending.delete(key);
      });
      task = { controller, promise, consumers: new Set() };
      cache.pending.set(key, task);
    }
    const shared = task;
    shared.consumers.add(signal);
    const release = () => {
      shared.consumers.delete(signal);
      // An immediate handoff (including StrictMode remounts) may still need it.
      queueMicrotask(() => {
        if (!shared.consumers.size && cache.pending.get(key) === shared) shared.controller.abort();
      });
    };
    signal.addEventListener("abort", release, { once: true });
    return shared.promise.then(result => {
      signal.throwIfAborted();
      return result;
    }).finally(() => signal.removeEventListener("abort", release));
  }

  function prefetch(from: number, count: number) {
    for (let i = from; i < Math.min(from + count, pages.length); i++) {
      if (signal.aborted) break;
      void request(i).catch(() => undefined);
      through = i;
    }
  }

  return {
    ready,
    request,
    warm() {
      if (!voice) prefetch(0, openingPages);
    },
    ahead(i: number) {
      if (!lookahead || signal.aborted) return;
      // Adopt already prepared pages, e.g. 1–2 from creation. Start 3–4
      // on page 1, then 5–6 on page 3. A jump starts at the new position.
      if (through < i) {
        through = i;
        while (through + 1 < pages.length) {
          const next = through + 1;
          if (!ready(next)) {
            const task = cache.pending.get(keys[next]);
            if (!task || task.controller.signal.aborted) break;
            // Retain an opening request if the studio unmounts during handoff.
            void request(next).catch(() => undefined);
          }
          through = next;
        }
      }
      if (through - i < lookahead) prefetch(through + 1, lookahead);
    },
    invalidate(i: number) {
      const entry = cache.ready.get(keys[i]);
      cache.ready.delete(keys[i]);
      if (entry?.cacheKey) void deleteCachedNarrationAudio(entry.cacheKey);
    },
  };
}

export type PageNarration = ReturnType<typeof createPageNarration>;

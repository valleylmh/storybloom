import "server-only";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import shanhaijingAudio from "./library/shanhaijing-audio.json";
import mimoAudio from "./library-mimo-audio.json";
import { formatNextBookAnnouncement } from "./reader/continuous-playback";
import manifest from "../../miniprogram/chinese-audio-manifest.json";
import animatedIdiomAudio from "../../content-drafts/chengyu/chengyu-101-105-audio.json";
import nextAnimatedIdiomAudio from "../../content-drafts/chengyu/chengyu-106-110-audio.json";
import commonIdiomManifest from "../../content-drafts/chengyu/chengyu-71-80-audio.json";
import secondCommonIdiomManifest from "../../content-drafts/chengyu/chengyu-81-90-audio.json";
import thirdCommonIdiomManifest from "../../content-drafts/chengyu/chengyu-91-100-audio.json";
import latestProverbManifest from "../../content-drafts/chengyu/chengyu-66-70-audio.json";
import nextLocalManifest from "../../content-drafts/chengyu/chengyu-61-65-audio.json";
import localManifest from "../../content-drafts/chengyu/chengyu-51-60-audio.json";
import haoqiLocalManifest from "../../content-drafts/haoqi/local-audio.json";
import qicheLocalManifest from "../../content-drafts/qiche/local-audio.json";
import richangLocalManifest from "../../content-drafts/richang/local-audio.json";
import qinziLocalManifest from "../../content-drafts/qinzi/local-audio.json";
import { validBookAudio } from "../../miniprogram/src/core/book-audio";
import type { BookAudio } from "../../miniprogram/src/core/types";
import { getBook } from "./library";
import type { StoryPage } from "@/types";
import { publishedBookAudio } from "./published-book-audio";
import { getLibraryAssetBaseUrl, libraryAssetUrl } from "@/lib/library-assets";

const localAnimatedAudio = {
  zh: { ...animatedIdiomAudio.zh, ...nextAnimatedIdiomAudio.zh, ...shanhaijingAudio.zh },
  en: { ...animatedIdiomAudio.en, ...nextAnimatedIdiomAudio.en, ...shanhaijingAudio.en },
  "zh-en": { ...animatedIdiomAudio["zh-en"], ...nextAnimatedIdiomAudio["zh-en"], ...shanhaijingAudio["zh-en"] },
};

export type MultilangWholeBookMode = "en" | "zh-en";
export type WholeBookAudioMode = "zh" | MultilangWholeBookMode;

export interface LibraryMultilangAudioManifestEntry extends BookAudio {
  provider?: "bailian" | "edge";
  voice?: string;
  model?: string;
  generatedAt?: string;
}

export interface LibraryMultilangAudioManifest {
  version: 1;
  en: Record<string, LibraryMultilangAudioManifestEntry>;
  "zh-en": Record<string, LibraryMultilangAudioManifestEntry>;
}

export interface LibraryBookAudioSet {
  chineseAudio?: BookAudio;
  englishAudio?: BookAudio;
  bilingualAudio?: BookAudio;
}

export const MULTILANG_AUDIO_MANIFEST_RELATIVE_PATH =
  "content-drafts/multilang-audio-manifest.json";

const EMPTY_MULTILANG_MANIFEST: LibraryMultilangAudioManifest = {
  version: 1,
  en: {},
  "zh-en": {},
};

let cachedMultilangManifest: {
  mtimeMs: number;
  data: LibraryMultilangAudioManifest;
} | null = null;

export function resetLibraryMultilangAudioManifestCache() {
  cachedMultilangManifest = null;
}

function resolveAssetSeriesId(seriesId: string, bookId: string): string {
  return seriesId === "yanyu" && getBook("yanyu", bookId) ? "chengyu" : seriesId;
}

export function computeLibraryBookAudioHash(
  pages: StoryPage[],
  mode: WholeBookAudioMode,
): string {
  if (mode === "zh") {
    return createHash("sha256")
      .update(
        JSON.stringify({
          version: 1,
          texts: pages.map((page) => page.zhText.trim()),
        }),
      )
      .digest("hex");
  }
  if (mode === "en") {
    return createHash("sha256")
      .update(
        JSON.stringify({
          version: 1,
          mode: "en",
          texts: pages.map((page) => page.enText.trim()),
        }),
      )
      .digest("hex");
  }
  return createHash("sha256")
    .update(
      JSON.stringify({
        version: 1,
        mode: "zh-en",
        texts: pages.map((page) => [page.zhText.trim(), page.enText.trim()]),
      }),
    )
    .digest("hex");
}

export function expectedLocalLibraryAudioPath(
  assetSeriesId: string,
  bookId: string,
  mode: WholeBookAudioMode,
  contentHash: string,
): string {
  return `/library/${assetSeriesId}/${bookId}/${mode}-${contentHash.slice(0, 16)}.mp3`;
}

function loadMultilangAudioManifest(): LibraryMultilangAudioManifest {
  const manifestPath = path.join(
    process.cwd(),
    "content-drafts",
    "multilang-audio-manifest.json",
  );
  if (!existsSync(manifestPath)) {
    cachedMultilangManifest = null;
    return EMPTY_MULTILANG_MANIFEST;
  }
  try {
    const mtimeMs = statSync(manifestPath).mtimeMs;
    if (cachedMultilangManifest && cachedMultilangManifest.mtimeMs === mtimeMs) {
      return cachedMultilangManifest.data;
    }
    const parsed = JSON.parse(
      readFileSync(manifestPath, "utf8"),
    ) as Partial<LibraryMultilangAudioManifest> | null;
    const normalized: LibraryMultilangAudioManifest = {
      version: 1,
      en: parsed?.en && typeof parsed.en === "object" ? parsed.en : {},
      "zh-en":
        parsed?.["zh-en"] && typeof parsed["zh-en"] === "object"
          ? parsed["zh-en"]
          : {},
    };
    cachedMultilangManifest = { mtimeMs, data: normalized };
    return normalized;
  } catch {
    return EMPTY_MULTILANG_MANIFEST;
  }
}

function validateAndNormalizeMultilangEntry(
  entry: LibraryMultilangAudioManifestEntry | undefined,
  assetSeriesId: string,
  bookId: string,
  mode: MultilangWholeBookMode,
  pages: StoryPage[],
  hash: string,
): BookAudio | undefined {
  if (!entry || entry.contentHash !== hash) return undefined;
  const expectedLocal = expectedLocalLibraryAudioPath(
    assetSeriesId,
    bookId,
    mode,
    hash,
  );
  if (
    entry.url === expectedLocal &&
    validBookAudio({ ...entry, url: `https://local.invalid${entry.url}` }, pages.length)
  ) {
    return {
      url: libraryAssetUrl(entry.url),
      pageStarts: entry.pageStarts,
      duration: entry.duration,
      contentHash: entry.contentHash,
    };
  }
  if (validBookAudio(entry, pages.length)) {
    return {
      url: entry.url,
      pageStarts: entry.pageStarts,
      duration: entry.duration,
      contentHash: entry.contentHash,
    };
  }
  return undefined;
}

/** Return only this book's verified public asset; never bundle the full registry in the client. */
export function getLibraryChineseAudio(
  seriesId: string,
  bookId: string,
  pages: StoryPage[],
): BookAudio | undefined {
  const hash = computeLibraryBookAudioHash(pages, "zh");
  const assetSeriesId = resolveAssetSeriesId(seriesId, bookId);
  const key = `${assetSeriesId}/${bookId}`;
  const audio = (manifest as Record<string, BookAudio>)[key];
  const published = publishedBookAudio(audio, hash, pages.length, getLibraryAssetBaseUrl());
  if (published) return published;
  const local =
    (localAnimatedAudio.zh as Record<string, BookAudio>)[key] ??
    (thirdCommonIdiomManifest as Record<string, BookAudio>)[key] ??
    (secondCommonIdiomManifest as Record<string, BookAudio>)[key] ??
    (commonIdiomManifest as Record<string, BookAudio>)[key] ??
    (qinziLocalManifest as Record<string, BookAudio>)[key] ??
    (richangLocalManifest as Record<string, BookAudio>)[key] ??
    (latestProverbManifest as Record<string, BookAudio>)[key] ??
    (haoqiLocalManifest as Record<string, BookAudio>)[key] ??
    (qicheLocalManifest as Record<string, BookAudio>)[key] ??
    (nextLocalManifest as Record<string, BookAudio>)[key] ??
    (localManifest as Record<string, BookAudio>)[key];
  // Bundled files are served by the current site, including localhost previews.
  // Validate their exact content-addressed path before reusing the timing validator.
  if (
    local?.contentHash === hash &&
    local.url === expectedLocalLibraryAudioPath(assetSeriesId, bookId, "zh", hash) &&
    validBookAudio({ ...local, url: `https://local.invalid${local.url}` }, pages.length)
  ) {
    return { ...local, url: libraryAssetUrl(local.url) };
  }
  return undefined;
}

type MimoBook = BookAudio & { announcements: Record<"zh" | "en", string> };
const publishedMimo = mimoAudio as Record<string, MimoBook>;

// Only publish a recording when both the spoken title and the immutable key match.
export function getLibraryAnnouncements(
  seriesId: string, bookId: string, book: { title: string; englishTitle: string },
) {
  const entry = publishedMimo[seriesId + "/" + bookId];
  const base = getLibraryAssetBaseUrl();
  if (!entry || !base) return;
  const urls: Partial<Record<"zh" | "en", string>> = {};
  for (const mode of ["zh", "en"] as const) {
    const { text } = formatNextBookAnnouncement(book, mode);
    const hash = createHash("sha256").update(text).digest("hex");
    const key = entry.announcements[mode];
    const match = /^\/library-audio\/v1\/([a-f0-9]{64})\/[a-f0-9]{64}\.mp3$/.exec(key);
    if (match?.[1] === hash) {
      urls[mode] = base + key;
    }
  }
  return urls;
}

export function getLibraryEnglishAudio(
  seriesId: string,
  bookId: string,
  pages: StoryPage[],
  manifestOverride?: Partial<LibraryMultilangAudioManifest>,
): BookAudio | undefined {
  if (!pages.length || pages.some((page) => !page.enText?.trim())) return undefined;
  const hash = computeLibraryBookAudioHash(pages, "en");
  if (!manifestOverride) {
    const entry = publishedMimo[seriesId + "/" + bookId];
    if (entry) {
      const { url, duration, contentHash, pageStarts } = entry;
      const audio = publishedBookAudio({ url, duration, contentHash, pageStarts }, hash, pages.length, getLibraryAssetBaseUrl());
      if (audio) return audio;
    }
  }
  const assetSeriesId = resolveAssetSeriesId(seriesId, bookId);
  const key = `${assetSeriesId}/${bookId}`;
  const source = manifestOverride ?? loadMultilangAudioManifest();
  return validateAndNormalizeMultilangEntry(
    source.en?.[key] ?? (manifestOverride ? undefined : (localAnimatedAudio["en"] as Record<string, BookAudio>)[key]),
    assetSeriesId,
    bookId,
    "en",
    pages,
    hash,
  );
}

export function getLibraryBilingualAudio(
  seriesId: string,
  bookId: string,
  pages: StoryPage[],
  manifestOverride?: Partial<LibraryMultilangAudioManifest>,
): BookAudio | undefined {
  if (
    !pages.length ||
    pages.some((page) => !page.zhText?.trim() || !page.enText?.trim())
  ) {
    return undefined;
  }
  const hash = computeLibraryBookAudioHash(pages, "zh-en");
  const assetSeriesId = resolveAssetSeriesId(seriesId, bookId);
  const key = `${assetSeriesId}/${bookId}`;
  const source = manifestOverride ?? loadMultilangAudioManifest();
  return validateAndNormalizeMultilangEntry(
    source["zh-en"]?.[key] ?? (manifestOverride ? undefined : (localAnimatedAudio["zh-en"] as Record<string, BookAudio>)[key]),
    assetSeriesId,
    bookId,
    "zh-en",
    pages,
    hash,
  );
}

/** Return all verified pre-generated whole-book audio assets for a library book. */
export function getLibraryBookAudio(
  seriesId: string,
  bookId: string,
  pages: StoryPage[],
  manifestOverride?: Partial<LibraryMultilangAudioManifest>,
): LibraryBookAudioSet {
  return {
    chineseAudio: getLibraryChineseAudio(seriesId, bookId, pages),
    englishAudio: getLibraryEnglishAudio(seriesId, bookId, pages, manifestOverride),
    bilingualAudio: getLibraryBilingualAudio(seriesId, bookId, pages, manifestOverride),
  };
}

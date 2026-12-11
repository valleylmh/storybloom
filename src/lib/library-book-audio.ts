import "server-only";
import { createHash } from "node:crypto";
import manifest from "../../miniprogram/chinese-audio-manifest.json";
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
import { libraryAssetUrl } from "@/lib/library-assets";

/** Return only this book's verified public asset; never bundle the full registry in the client. */
export function getLibraryChineseAudio(seriesId: string, bookId: string, pages: StoryPage[]): BookAudio | undefined {
  const hash = createHash("sha256").update(JSON.stringify({ version: 1, texts: pages.map(page => page.zhText.trim()) })).digest("hex");
  const assetSeriesId = seriesId === "yanyu" && getBook("yanyu", bookId) ? "chengyu" : seriesId;
  const key = `${assetSeriesId}/${bookId}`;
  const audio = (manifest as Record<string, BookAudio>)[key];
  if (audio?.contentHash === hash && validBookAudio(audio, pages.length)) return audio;
  const local = (thirdCommonIdiomManifest as Record<string, BookAudio>)[key] ?? (secondCommonIdiomManifest as Record<string, BookAudio>)[key] ?? (commonIdiomManifest as Record<string, BookAudio>)[key] ?? (qinziLocalManifest as Record<string, BookAudio>)[key] ?? (richangLocalManifest as Record<string, BookAudio>)[key] ?? (latestProverbManifest as Record<string, BookAudio>)[key] ?? (haoqiLocalManifest as Record<string, BookAudio>)[key] ?? (qicheLocalManifest as Record<string, BookAudio>)[key] ?? (nextLocalManifest as Record<string, BookAudio>)[key] ?? (localManifest as Record<string, BookAudio>)[key];
  // Bundled files are served by the current site, including localhost previews.
  // Validate their exact content-addressed path before reusing the timing validator.
  if (local?.contentHash === hash &&
      local.url === `/library/${assetSeriesId}/${bookId}/zh-${hash.slice(0, 16)}.mp3` &&
      validBookAudio({ ...local, url: `https://local.invalid${local.url}` }, pages.length)) return { ...local, url: libraryAssetUrl(local.url) };
  return undefined;
}

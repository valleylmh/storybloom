import { getBook } from "../../src/lib/library";
import { getLibraryChineseAudio } from "../../src/lib/library-book-audio";
import { toLibraryAssetPath } from "../../src/lib/library-assets";
import { validBookAudio } from "../../miniprogram/src/core/book-audio";
import type { Book } from "../../miniprogram/src/core/types";
import { bookAudioHash } from "./miniprogram-book-audio";

/** Resolve both content-addressed recordings and the site's bundled Chinese tracks.
 * Only the configured HTTPS origin may enter the full mini program. */
export function fullBookAudio(book: Book, base: string) {
  if (!base) return undefined;
  const [series, id] = book.id.split("/");
  const source = getBook(series, id);
  const candidate = book.chineseAudio ?? (source && getLibraryChineseAudio(series, id, source.pages));
  if (!candidate || candidate.contentHash !== bookAudioHash(book)) return undefined;
  const path = toLibraryAssetPath(candidate.url);
  const url = path.startsWith("/library/") ? base + path : path;
  if (!url.startsWith(base + "/library/") && !url.startsWith(base + "/library-audio/v1/")) return undefined;
  const track = { ...candidate, url };
  if (!validBookAudio(track, book.pages.length)) return undefined;
  return track;
}

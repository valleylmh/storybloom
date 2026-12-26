import { validBookAudio } from "../../miniprogram/src/core/book-audio";
import type { BookAudio } from "../../miniprogram/src/core/types";

// A checked-in entry is a storage key, never permission to fetch a remote host.
export function publishedBookAudio(
  entry: BookAudio | undefined,
  hash: string,
  pageCount: number,
  base: string,
): BookAudio | undefined {
  if (!entry || !base || entry.contentHash !== hash) return;
  const match = /^\/library-audio\/v1\/([a-f0-9]{64})\/[a-f0-9]{64}\.mp3$/.exec(entry.url);
  if (!match || match[1] !== hash) return;
  const url = base.replace(/\/+$/, "") + entry.url;
  const asset = { ...entry, url };
  return validBookAudio(asset, pageCount) ? asset : undefined;
}

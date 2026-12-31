import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getAllSeries, getSeriesBooks } from "../src/lib/library";
import { exportMiniContent } from "../scripts/lib/miniprogram-content";
import { bookAudioHash } from "../scripts/lib/miniprogram-book-audio";
import { publishedBookAudio } from "../src/lib/published-book-audio";
import type { BookAudio } from "../miniprogram/src/core/types";

describe("published Chinese book audio assets", () => {
  it("maps every migrated recording to a published book with matching text and timing", () => {
    const exported = exportMiniContent(getAllSeries(), getSeriesBooks, "");
    const manifest = JSON.parse(readFileSync("miniprogram/chinese-audio-manifest.json", "utf8")) as Record<string, BookAudio>;
    expect(Object.keys(manifest).length).toBeGreaterThanOrEqual(251);
    const urls = new Set<string>();
    for (const [id, audio] of Object.entries(manifest)) {
      const book = exported.books[id];
      expect(book, id).toBeDefined();
      expect(audio.contentHash, book.id).toBe(bookAudioHash(book));
      const published = publishedBookAudio(audio, bookAudioHash(book), book.pages.length, "https://media.example.org");
      expect(published?.url).toBe("https://media.example.org" + audio.url);
      const url = new URL(published!.url);
      expect(url.pathname).toBe(audio.url);
      expect(publishedBookAudio(audio, audio.contentHash, book.pages.length, "")).toBeUndefined();
      expect(publishedBookAudio(published, audio.contentHash, book.pages.length, "https://other.example.org")).toBeUndefined();
      expect(url.pathname).toMatch(/^\/library-audio\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}\.mp3$/);
      expect(url.pathname.split("/")[3]).toBe(audio.contentHash);
      urls.add(audio.url);
      expect(url.search).toBe("");
    }
    expect(urls.size).toBe(Object.keys(manifest).length);
  });
});

it("includes both R2 layouts for every full-library book, and rejects stale or foreign tracks", async () => {
  const { fullBookAudio } = await import("../scripts/lib/miniprogram-full-audio");
  const { books } = exportMiniContent(getAllSeries(), getSeriesBooks, "");
  const base = "https://audio.example.org";
  const list = JSON.parse(readFileSync("miniprogram/chinese-audio-manifest.json", "utf8")) as Record<string, BookAudio>;
  const prefixes = new Set<string>();
  for (const book of Object.values(books)) {
    book.chineseAudio = publishedBookAudio(list[book.id], bookAudioHash(book), book.pages.length, base);
    const track = fullBookAudio(book, base);
    expect(track, book.id).toBeDefined();
    expect(new URL(track!.url).origin).toBe(base);
    prefixes.add(new URL(track!.url).pathname.split("/")[1]);
    expect(track!.pageStarts).toHaveLength(book.pages.length);
    expect(fullBookAudio(book, "")).toBeUndefined();
    expect(fullBookAudio({ ...book, chineseAudio: { ...track!, url: "https://elsewhere.example.org/library/track.mp3" } }, base)).toBeUndefined();
    const changed = book.pages.map((page, i) => i ? page : { ...page, zh: page.zh + "新" });
    expect(fullBookAudio({ ...book, pages: changed }, base)).toBeUndefined();
  }
  expect(prefixes).toEqual(new Set(["library-audio", "library"]));
});

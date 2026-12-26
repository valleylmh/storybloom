import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import manifest from "@/lib/library-mimo-audio.json";
import { computeLibraryBookAudioHash, getLibraryAnnouncements, getLibraryEnglishAudio } from "@/lib/library-book-audio";
import { formatNextBookAnnouncement } from "@/lib/reader/continuous-playback";
import { getReadyAnnouncementUrl, prefetchAnnouncementAudio } from "@/lib/reader/next-book-announcement";

vi.mock("@/lib/library-assets", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/library-assets")>(),
  getLibraryAssetBaseUrl: () => "https://media.example.test",
}));

describe("published MiMo library recordings", () => {
  it("matches each recorded book, page timeline and spoken title to its text", () => {
    const books = getAllSeries().flatMap(s => getPublishedBooks(s.id));
    const keys = new Set(Object.keys(manifest));
    for (const book of books) {
      const { seriesId, id, pages } = book;
      if (!keys.delete(seriesId + "/" + id)) continue;
      const asset = getLibraryEnglishAudio(seriesId, id, pages);
      expect(asset?.contentHash).toBe(computeLibraryBookAudioHash(pages, "en"));
      expect(asset?.pageStarts).toHaveLength(pages.length);
      const title = { title: book.title, englishTitle: bookEnglishTitle(book) };
      const announcements = getLibraryAnnouncements(seriesId, id, title);
      for (const lang of ["zh","en"] as const) {
        const hash = createHash("sha256").update(formatNextBookAnnouncement(title, lang).text).digest("hex");
        expect(announcements?.[lang]).toContain("https://media.example.test/library-audio/v1/" + hash + "/");
      }
    }
    expect(keys.size).toBe(0);
  });

  it("uses published intros without a runtime synthesis request", async () => {
    const book = { title: "春天", englishTitle: "Spring", announcements: { zh: "/zh.mp3", en: "/en.mp3" } };
    const fetchImpl = vi.fn();
    expect(getReadyAnnouncementUrl(book, "en")).toBe("/en.mp3");
    expect(getReadyAnnouncementUrl(book, "zh-en")).toBe("/zh.mp3");
    expect(await prefetchAnnouncementAudio(book, "zh", { fetchImpl })).toBe("/zh.mp3");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

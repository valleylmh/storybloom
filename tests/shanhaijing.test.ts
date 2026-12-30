import { expect, it } from "vitest";
import { getBookByEnglishSlug, getPublishedBooks, getSeries } from "../src/lib/library";
import { getLibraryBookAudio } from "../src/lib/library-book-audio";

it("publishes Lushu with animated pages and timed narration", () => {
  const books = getPublishedBooks("shanhaijing");
  expect(getSeries("shanhaijing")?.bookCount).toBe(books.length);
  const book = getBookByEnglishSlug("shanhaijing", "lushu-and-the-voice-beyond-the-hill")!;
  expect(books).toContain(book);
  expect(book.coverImage).toMatch(/lu-shu\/cover\.webp$/);
  expect(book.pages).toHaveLength(18);
  book.pages.forEach((page, index) => {
    expect(page.animatedIllustration).toBe(true);
    expect(page.imageUrl?.endsWith(`/shanhaijing/lu-shu/${index + 1}.webp`)).toBe(true);
    expect(page.zhText && page.enText).toBeTruthy();
  });
  const audio = getLibraryBookAudio(book.seriesId, book.id, book.pages);
  for (const track of [audio.chineseAudio, audio.englishAudio, audio.bilingualAudio]) {
    expect(track?.pageStarts).toHaveLength(18);
    expect(track!.pageStarts[0]).toBe(0);
    expect(track!.pageStarts.every((start, index) => start < (track!.pageStarts[index + 1] ?? track!.duration))).toBe(true);
  }
});

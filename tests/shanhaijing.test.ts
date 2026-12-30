import { expect, it } from "vitest";
import { getBookByEnglishSlug, getPublishedBooks, getSeries } from "../src/lib/library";
import { getLibraryBookAudio } from "../src/lib/library-book-audio";
import { createLibraryBookSummary } from "../src/lib/library/catalog";

it.each([
  ["lu-shu", "lushu-and-the-voice-beyond-the-hill", 6, 1],
  ["xuan-gui", "xuangui-and-the-mysterious-crack", 10, 2],
] as const)("publishes %s with animated pages and timed narration", (id, slug, coverPage, order) => {
  const books = getPublishedBooks("shanhaijing");
  expect(getSeries("shanhaijing")?.bookCount).toBe(books.length);
  const book = getBookByEnglishSlug("shanhaijing", slug)!;
  expect(book.id).toBe(id);
  expect(book.order).toBe(order);
  expect(book.coverPage).toBe(coverPage);
  expect(books).toContain(book);
  const series = getSeries("shanhaijing")!;
  const cover = book.pages[coverPage - 1].imageUrl;
  expect(book.coverImage).toBe(cover);
  if (order === 1) expect(series.coverImage).toBe(cover);
  expect(createLibraryBookSummary(series, book, "").coverImage).toBe(cover);
  expect(book.pages).toHaveLength(18);
  book.pages.forEach((page, index) => {
    expect(page.animatedIllustration).toBe(true);
    expect(page.imageUrl?.endsWith(`/shanhaijing/${id}/${index + 1}.webp`)).toBe(true);
    expect(page.zhText && page.enText).toBeTruthy();
  });
  const audio = getLibraryBookAudio(book.seriesId, book.id, book.pages);
  for (const track of [audio.chineseAudio, audio.englishAudio, audio.bilingualAudio]) {
    expect(track?.pageStarts).toHaveLength(18);
    expect(track!.pageStarts[0]).toBe(0);
    expect(track!.pageStarts.every((start, index) => start < (track!.pageStarts[index + 1] ?? track!.duration))).toBe(true);
  }
});

import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/library/catalog/route";
import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { createLibraryBookSummary, type LibraryBookSummary } from "@/lib/library/catalog";
import { getLibraryContentId } from "@/lib/library/content-id";
import { getAllTopics } from "@/lib/library/topics";

describe("on-demand library catalog", () => {
  it("preserves shelf order, favorite keys and preview cards without story bodies", async () => {
    const catalog: LibraryBookSummary[] = await GET().json();
    const series = getAllSeries();
    expect(catalog.map(book => book.contentId)).toEqual(
      series.flatMap(item => getPublishedBooks(item.id).map(getLibraryContentId)),
    );
    for (const item of series) {
      const books = catalog.filter(book => book.seriesId === item.id);
      expect(books).toHaveLength(item.bookCount);
      expect(books.slice(0, 8).map(book => ({ ...book, searchText: "" }))).toEqual(
        getPublishedBooks(item.id).slice(0, 8).map(book => createLibraryBookSummary(item, book, "")),
      );
    }
    expect(catalog.some(book => book.comingSoon || "pages" in book)).toBe(false);
  });

  it("keeps poems, subseries and topic names in the deferred search index", async () => {
    const catalog: LibraryBookSummary[] = await GET().json();
    const index = new Map(catalog.map(book => [book.contentId, book.searchText]));
    const topics = getAllTopics();
    for (const item of getAllSeries()) {
      for (const book of getPublishedBooks(item.id)) {
        const id = getLibraryContentId(book);
        const words = [
          book.poem?.author, ...(book.poem?.originalLines ?? []), book.subseries?.title,
          ...topics.filter(topic => topic.bookIds.includes(id)).map(topic => topic.name),
        ];
        for (const word of words) if (word) expect(index.get(id)).toContain(word);
      }
    }
  });
});

import { describe, expect, it } from "vitest";
import { getHomeFeaturedLibraryBooks, HOME_FEATURED_LIBRARY_BOOKS } from "../src/lib/library/home-featured";
import { getBook, getSeries } from "../src/lib/library";
import { bookEnglishTitle } from "../src/lib/library/english-titles";
import { legacyEnglishLibraryPath, libraryBookPath } from "../src/lib/library/paths";

describe("homepage library series selection", () => {
  it("links both shelves directly to the edition named on each card", () => {
    for (const locale of ["zh", "en"] as const) {
      const cards = getHomeFeaturedLibraryBooks(locale);
      HOME_FEATURED_LIBRARY_BOOKS.forEach(({ seriesId, id }, index) => {
        const book = getBook(seriesId, id)!;
        expect(cards[index].title).toBe(locale === "en" ? bookEnglishTitle(book) : book.title);
        expect(cards[index].href).toBe(libraryBookPath(book, locale));
        expect(legacyEnglishLibraryPath(cards[index].href)).toBeUndefined();
      });
    }
  });

  it("keeps the curated homepage trio and leaves tangshi in the library", () => {
    expect(HOME_FEATURED_LIBRARY_BOOKS).toHaveLength(3);
    expect(
      new Set(HOME_FEATURED_LIBRARY_BOOKS.map((book) => book.seriesId)).size,
    ).toBe(3);
    expect(
      HOME_FEATURED_LIBRARY_BOOKS.map((book) => String(book.seriesId)),
    ).not.toContain("tangshi");

    for (const featured of HOME_FEATURED_LIBRARY_BOOKS) {
      const series = getSeries(featured.seriesId);
      const book = getBook(featured.seriesId, featured.id);

      expect(series?.title).toBe(featured.seriesTitle);
      expect(series?.accent).toBe(featured.accent);
      expect(book?.comingSoon).not.toBe(true);
      expect(book?.title).toBe(featured.title);
      expect(book?.subtitle).toBe(featured.subtitle);
      expect(book?.pages[0]?.imageUrl).toBe(featured.coverImage);
      expect(featured.href).toBe(`/library/${featured.seriesId}/${featured.id}`);
    }
  });
});

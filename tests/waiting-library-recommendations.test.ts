import { beforeAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/library/reading-catalog/route";
import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { legacyEnglishLibraryPath, libraryBookPath } from "@/lib/library/paths";
import { buildWaitingSearchIndex, recommendWaitingBooks, type WaitingSeries } from "@/lib/library/waiting-recommendations";

describe("library recommendations during story generation", () => {
  let catalog: WaitingSeries[];
  let index: ReturnType<typeof buildWaitingSearchIndex>;
  beforeAll(async () => {
    catalog = await GET().json();
    index = buildWaitingSearchIndex(catalog);
  });

  it("serves only published books, in both canonical editions, without full story payloads", () => {
    expect(catalog.map(item => item.id)).toEqual(getAllSeries().filter(item => item.bookCount).map(item => item.id));
    for (const series of catalog) {
      const books = getPublishedBooks(series.id);
      expect(series.books.map(book => book.href)).toEqual(books.map(book => libraryBookPath(book)));
      expect(series.books.map(book => book.enHref)).toEqual(books.map(book => libraryBookPath(book, "en")));
      expect(series.books.some(book => !book.enHref || legacyEnglishLibraryPath(book.enHref) || "pages" in book)).toBe(false);
    }
  });

  it.each([
    ["下午在工地看挖土机搬石头", "挖掘机的大铲子有什么本领"],
    ["My son wants to know how fire engines help put out fires.", "消防车为什么要鸣笛"],
    ["Tell me about an excavtor.", "挖掘机的大铲子有什么本领"],
    ["爸爸陪我学骑自行车，可我有点怕摔倒", "小车轮，慢慢转"],
    ["今晚孩子怕黑，不敢关灯睡觉", "今晚的小灯可以亮着吗"],
    ["第一天上幼儿园，在门口一直哭", "门口的再见小仪式"],
    ["想读李白的《静夜思》", "静夜思"],
    ["Why is the sky blue?", "天空为什么是蓝色的"],
  ])("ranks a relevant book first for %s", (idea, title) => {
    expect(recommendWaitingBooks(index, idea)[0]).toMatchObject({ matched: true, book: { title } });
  });

  it("returns diverse unlabelled picks for missing topics and never repeats a match as a fallback", () => {
    for (const idea of ["", "随便写一本好看的绘本", "a story for my child", "a phlogiston nebula"]) {
      const picks = recommendWaitingBooks(index, idea);
      expect(new Set(picks.map(item => item.series.id)).size).toBe(4);
      expect(picks.some(item => item.matched)).toBe(false);
    }
    const picks = recommendWaitingBooks(index, "挖土机在工地挖坑");
    expect(new Set(picks.map(item => item.book.href)).size).toBe(picks.length);
    const flags = picks.map(item => Number(item.matched));
    expect(flags).toEqual([...flags].sort((a, b) => b - a));
  });

  it("filters within each selected series even when the original idea matches a different one", () => {
    for (const series of catalog) {
      const picks = recommendWaitingBooks(index, "救护车", series.id);
      expect(picks).toHaveLength(Math.min(4, series.books.length));
      expect(picks.every(item => item.series.id === series.id)).toBe(true);
    }
  });
});

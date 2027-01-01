import haoqiPlan59 from "../content-drafts/haoqi/batch-59-63/plan.json";
import haoqiPlan54 from "../content-drafts/haoqi/batch-54-58/plan.json";
import haoqiNewPlan from "../content-drafts/haoqi/batch-49-53/plan.json";
import haoqiPreviousPlan from "../content-drafts/haoqi/batch-31-48/plan.json";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import { libraryAssetUrl, toLibraryAssetPath } from "@/lib/library-assets";
import {
  findAdjacentPublishedBooks,
  getAdjacentBooks,
  getAllSeries,
  getBook,
  getPublishedBookCount,
  getPublishedBooks,
  getSeries,
  getSeriesBooks,
} from "@/lib/library";
import type { LibraryBook } from "@/types/library";

const CHENGYU_BOOK_IDS = [
  "shou-zhu-dai-tu",
  "hu-jia-hu-wei",
  "hua-she-tian-zu",
  "ba-miao-zhu-zhang",
  "wang-yang-bu-lao",
  "jing-di-zhi-wa",
  "yu-gong-yi-shan",
  "ke-zhou-qiu-jian",
  "yan-er-dao-ling",
  "dui-niu-tan-qin",
  "ye-gong-hao-long",
  "zi-xiang-mao-dun",
  "lan-yu-chong-shu",
  "mai-du-huan-zhu",
  "nan-yuan-bei-zhe",
  "bei-gong-she-ying",
  "sai-weng-shi-ma",
  "wen-ji-qi-wu",
  "tie-chu-cheng-zhen",
  "xiong-you-cheng-zhu",
  "hua-long-dian-jing",
  "cao-chong-cheng-xiang",
  "lao-ma-shi-tu",
  "han-dan-xue-bu",
  "cheng-men-li-xue",
  "wei-bian-san-jue",
  "shui-di-shi-chuan",
  "shu-neng-sheng-qiao",
  "wang-mei-zhi-ke",
  "meng-mu-san-qian",
  "qi-ren-you-tian",
  "zhuan-xin-zhi-zhi",
  "zhao-san-mu-si",
  "kai-juan-you-yi",
  "yu-bang-xiang-zheng",
  "ru-mu-san-fen",
  "zao-bi-tou-guang",
  "nang-ying-ye-du",
  "san-gu-mao-lu",
  "jing-wei-tian-hai",
  "gao-shan-liu-shui",
  "tong-zhou-gong-ji",
  "kong-rong-rang-li",
  "wang-yang-xing-tan",
  "luo-yang-zhi-gui",
  "san-ren-cheng-hu",
  "mao-sui-zi-jian",
  "guan-bao-zhi-jiao",
  "da-gong-wu-si",
  "an-tu-suo-ji",
];
const PROVERB_BOOK_IDS = [
  "zhong-ren-shi-chai", "xin-ji-chi-bu-liao-re-dou-fu", "yi-fen-geng-yun",
  "yuan-qin-bu-ru-jin-lin", "zeng-ren-mei-gui", "chi-yi-qian-zhang-yi-zhi",
  "qian-li-zhi-xing", "chi-you-suo-duan", "yi-ye-zhang-mu", "ba-xian-guo-hai",
];
const MORE_PROVERB_BOOK_IDS = ["san-ge-chou-pi-jiang", "mo-dao-bu-wu-kan-chai-gong", "yuan-shui-jiu-bu-liao-jin-huo", "lu-yao-zhi-ma-li", "yi-cun-guang-yin"];
const LATEST_PROVERB_BOOK_IDS = ["san-tian-da-yu", "luo-bo-qing-cai", "you-jie-you-huan", "san-bai-liu-shi-hang", "chi-shui-bu-wang-wa-jing-ren"];
const COMMON_CHENGYU_BOOK_IDS = [
  "ban-tu-er-fei", "yi-nuo-qian-jin", "xue-zhong-song-tan", "qu-chang-bu-duan",
  "jiang-xin-bi-xin", "yi-ju-liang-de", "jing-jing-you-tiao", "shi-ban-gong-bei",
  "de-yi-wang-xing", "mang-ren-mo-xiang",
];
const ALL_CHENGYU_BOOK_IDS = [
  ...CHENGYU_BOOK_IDS,
  ...PROVERB_BOOK_IDS.slice(6),
  ...COMMON_CHENGYU_BOOK_IDS,
  "liu-an-hua-ming", "fu-jing-qing-zui", "san-si-er-xing", "qi-xin-xie-li", "yin-di-zhi-yi",
  "ju-yi-fan-san", "you-bei-wu-huan", "xun-xu-jian-jin", "jing-yi-qiu-jing", "shi-jin-bu-mei",
  "wen-gu-zhi-xin", "bu-chi-xia-wen", "ji-si-guang-yi", "jian-ting-ze-ming", "shi-shi-qiu-shi",
  "liang-li-er-xing", "chi-zhi-yi-heng", "jian-xian-si-qi", "li-shang-wang-lai", "kai-cheng-bu-gong",
  "zhuang-zhou-meng-die", "yi-ming-jing-ren", "jing-gong-zhi-niao", "hua-bing-chong-ji", "jin-shang-tian-hua",
  "yi-ye-zhi-qiu", "ru-yu-de-shui", "he-li-ji-qun", "cheng-feng-po-lang", "shui-luo-shi-chu",
];
const XIYOUJI_BOOK_IDS = [
  "shi-hou-chu-shi",
  "mu-fa-du-dong-hai",
  "san-geng-wu-an-hao",
  "qi-shi-er-bian-lian-xi",
  "long-gong-shi-san-bao",
  "ding-hai-shen-zhen-ren-zhu",
  "tian-ma-yuan-zhi-ban-biao",
  "pan-tao-yuan-de-qing-tie",
  "da-nao-tian-gong",
  "wu-xing-shan-xia",
  "shuang-cha-ling-ren-lu",
  "shi-tu-xiang-yu",
  "bai-long-ma",
  "hei-feng-shan-hu-jia-sha",
  "gao-lao-zhuang-yu-ba-jie",
  "gao-lao-zhuang-fen-xing-li",
  "huang-feng-ling-ding-feng-zhu",
  "liu-sha-he-shou-sha-seng",
  "si-sheng-shi-chan-xin",
  "wu-zhuang-guan-ren-shen-guo",
  "san-da-bai-gu-jing",
  "hua-guo-shan-qing-shi-xiong",
  "bao-xiang-guo-jiu-gong-zhu",
  "zhi-dou-jin-jiao-yin-jiao",
  "bao-lin-si-jie-ye-xin",
  "wu-ji-guo-bian-zhen-wang",
  "huo-yun-dong-shou-hong-hai-er",
  "hei-shui-he-bian-tuo-long",
  "che-chi-guo-san-chang-bi-shi",
  "tong-tian-he-jiu-tong-zi",
  "tong-tian-he-an-quan-lu",
  "jin-dou-dong-shou-qing-niu",
  "nu-er-guo-ci-bie",
  "zhen-jia-mei-hou-wang",
  "san-jie-ba-jiao-shan",
  "ji-sai-guo-sao-bao-ta",
  "jing-ji-ling-kai-lu",
  "mu-xian-an-shi-hui",
  "xiao-lei-yin-si-shi-jia-fo",
  "qi-jue-shan-qing-guo-xiang",
  "zhu-zi-guo-wen-wen-zhen",
  "zhu-zi-guo-jie-xin-jie",
  "pan-si-dong-qiao-tuo-xian",
  "huang-hua-guan-jie-cai-cha",
  "shi-tuo-ling-san-guan",
  "bi-qiu-guo-hu-tong-xin",
  "wu-di-dong-zhao-shi-fu",
  "mie-fa-guo-huan-xin-yi",
  "yin-wu-shan-bian-zhen-ying",
  "feng-xian-jun-qiu-gan-yu",
  "yu-hua-zhou-shou-xin-tu",
  "yu-hua-zhou-zhao-gong-ju",
  "jin-ping-fu-shou-hua-deng",
  "tian-zhu-guo-bian-yu-tu",
  "tong-tai-fu-jie-shan-yuan",
  "kou-fu-ci-bie",
  "kou-zhai-shi-bao",
  "wu-kong-xun-zhen-zheng",
  "ling-yun-du-guo-qiao",
  "wu-zi-jing-shu",
  "zhen-jing-dao-shou",
  "lao-yuan-wen-jiu-nuo",
  "shai-jing-shi-liu-hen",
  "chang-an-gong-de-yuan-man"
];
const XIYOUJI_EPISODE_NUMBERS = [1, 2, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60];
const haoqiBatchPlan = [...haoqiPreviousPlan, ...haoqiNewPlan, ...haoqiPlan54, ...haoqiPlan59];
const HAOQI_BOOK_IDS = [
  "tian-kong-wei-shen-me-shi-lan-se",
  "yue-liang-wei-shen-me-gen-zhe-wo-zou",
  "xing-xing-wei-shen-me-hui-zha-yan",
  "wei-shen-me-hui-xia-yu",
  "cai-hong-shi-zen-me-lai-de",
  "feng-wei-shen-me-hui-chui",
  "shu-ye-wei-shen-me-hui-bian-huang",
  "wei-shen-me-yao-shui-jiao",
  "du-zi-wei-shen-me-hui-gu-gu-jiao",
  "hai-shui-wei-shen-me-shi-xian-de",
  "hai-lang-wei-shen-me-yi-xia-yi-xia",
  "chao-xi-wei-shen-me-hui-zhang-luo",
  "bai-tian-wei-shen-me-kan-bu-jian-xing-xing",
  "yun-wei-shen-me-hui-piao",
  "xue-wei-shen-me-shi-bai-se-de",
  "lu-zhu-shi-zen-me-lai-de",
  "ying-zi-wei-shen-me-gen-zhe-wo",
  "jing-zi-wei-shen-me-neng-zhao-chu-wo",
  "fei-zao-pao-wei-shen-me-you-cai-se",
  "da-lei-wei-shen-me-hui-xiang",
  "wei-shen-me-xian-kan-dao-shan-dian-zai-ting-dao-lei-sheng",
  "bing-wei-shen-me-fu-zai-shui-mian",
  "re-qi-qiu-wei-shen-me-neng-fei",
  "niao-wei-shen-me-hui-fei",
  "yu-wei-shen-me-neng-zai-shui-li-hu-xi",
  "ying-huo-chong-wei-shen-me-hui-fa-guang",
  "xiang-ri-kui-wei-shen-me-chao-zhe-tai-yang",
  "zhi-wu-wei-shen-me-xu-yao-yang-guang",
  "mao-de-hu-zi-you-shen-me-yong",
  "ban-ma-wei-shen-me-you-tiao-wen",
];
const MAX_LIBRARY_IMAGE_SIZE_BYTES = 300 * 1024;

describe("library access functions", () => {
  it("lists the chengyu series with a consistent published book count", () => {
    const chengyu = getAllSeries().find((series) => series.id === "chengyu");
    const publishedBooks = getSeriesBooks("chengyu").filter(
      (book) => !book.comingSoon,
    );

    expect(chengyu).toBeDefined();
    expect(chengyu?.bookCount).toBe(getPublishedBookCount("chengyu"));
    expect(getPublishedBooks("chengyu")).toEqual(publishedBooks);
    expect(getPublishedBookCount("chengyu")).toBe(ALL_CHENGYU_BOOK_IDS.length);
    expect(getPublishedBooks("chengyu").map((book) => book.id)).toEqual(
      ALL_CHENGYU_BOOK_IDS,
    );
    expect(getPublishedBookCount()).toBe(
      getAllSeries().reduce(
        (total, series) => total + getPublishedBookCount(series.id),
        0,
      ),
    );
    expect(getSeries("chengyu")).toEqual(chengyu);
  });

  it("returns a book with 8 bilingual StoryPage pages", () => {
    const book = getBook("chengyu", "shou-zhu-dai-tu");

    expect(book).not.toBeNull();
    expect(book?.pages).toHaveLength(8);
    for (const page of book?.pages ?? []) {
      expect(page.zhText).toBeTruthy();
      expect(page.enText).toBeTruthy();
      expect(page.illustrationPrompt).toBeTruthy();
    }
    expect(book?.pages.map((page) => page.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("includes exactly the published chengyu books in sitemap order", () => {
    const entries = sitemap().filter((entry) => !new URL(entry.url).pathname.startsWith("/en/"));
    const baseUrl = entries[0].url.replace(/\/$/, "");
    const bookUrlPrefix = `${baseUrl}/library/chengyu/`;
    const bookUrls = entries
      .map((entry) => entry.url)
      .filter((url) => url.startsWith(bookUrlPrefix));
    const expectedBookUrls = ALL_CHENGYU_BOOK_IDS.map(
      (bookId) => `${bookUrlPrefix}${bookId}`,
    );

    expect(bookUrls).toEqual(expectedBookUrls);
  });

  it("keeps each chengyu book's illustration URLs in its own directory", () => {
    const expectedUrls = (bookId: string) =>
      Array.from(
        { length: 8 },
        (_, index) => libraryAssetUrl(`/library/chengyu/${bookId}/${index + 1}.webp`),
      );
    let verifiedImageCount = 0;

    for (const [index, bookId] of CHENGYU_BOOK_IDS.entries()) {
      const book = getBook("chengyu", bookId);
      const imageUrls = expectedUrls(bookId);

      expect(book).toMatchObject({
        id: bookId,
        seriesId: "chengyu",
        order: index + 1,
        publishedAt:
          index < 10
            ? "2026-07-20"
            : index < 20
              ? "2026-07-29"
              : index < 30
                ? "2026-07-30"
                : index < 40
                  ? "2026-08-17"
                  : "2026-08-18",
      });
      expect(book?.comingSoon).not.toBe(true);
      expect(book?.pages).toHaveLength(8);
      expect(book?.pages.map((page) => page.imageUrl)).toEqual(imageUrls);
      expect(
        book?.pages.every((page) => page.imageStatus === "complete"),
      ).toBe(true);

      for (const [pageIndex] of imageUrls.entries()) {
        const imagePath = join(
          process.cwd(),
          "public",
          "library",
          "chengyu",
          bookId,
          `${pageIndex + 1}.webp`,
        );
        const imageExists = existsSync(imagePath);

        expect(imageExists, `${imagePath} should exist`).toBe(true);
        if (!imageExists) {
          continue;
        }

        const imageStats = statSync(imagePath);
        expect(imageStats.isFile(), `${imagePath} should be a file`).toBe(true);
        expect(imageStats.size, `${imagePath} should not be empty`).toBeGreaterThan(
          0,
        );
        expect(
          imageStats.size,
          `${imagePath} should not exceed 300KB`,
        ).toBeLessThanOrEqual(MAX_LIBRARY_IMAGE_SIZE_BYTES);
        verifiedImageCount += 1;
      }
    }

    expect(verifiedImageCount).toBe(CHENGYU_BOOK_IDS.length * 8);
  });

  it("returns null for unknown series or book ids", () => {
    expect(getSeries("unknown")).toBeNull();
    expect(getBook("chengyu", "unknown")).toBeNull();
    expect(getBook("unknown", "shou-zhu-dai-tu")).toBeNull();
    expect(getSeriesBooks("unknown")).toEqual([]);
  });

  it("computes adjacent books by series order", () => {
    for (const [index, bookId] of ALL_CHENGYU_BOOK_IDS.entries()) {
      const { previous, next } = getAdjacentBooks("chengyu", bookId);

      expect(previous?.id ?? null).toBe(ALL_CHENGYU_BOOK_IDS[index - 1] ?? null);
      expect(next?.id ?? null).toBe(ALL_CHENGYU_BOOK_IDS[index + 1] ?? null);
    }

    expect(getAdjacentBooks("chengyu", "unknown")).toEqual({
      previous: null,
      next: null,
    });
  });

  it("skips coming-soon gaps when finding published neighbors", () => {
    const template = getBook("chengyu", "shou-zhu-dai-tu");
    expect(template).not.toBeNull();

    const makeBook = (
      id: string,
      order: number,
      comingSoon = false,
    ): LibraryBook => ({
      ...template!,
      id,
      order,
      comingSoon,
    });
    const books = [
      makeBook("first", 1),
      makeBook("draft-before", 2, true),
      makeBook("current", 3),
      makeBook("draft-after", 4, true),
      makeBook("last", 5),
    ];

    const { previous, next } = findAdjacentPublishedBooks(books, "current");

    expect(previous?.id).toBe("first");
    expect(next?.id).toBe("last");
  });
});

describe("xiyouji and haoqi published series (tasks B/C)", () => {
  it("publishes the curated chronological xiyouji books with complete optimized images", () => {
    const books = getSeriesBooks("xiyouji");
    expect(books).toHaveLength(XIYOUJI_BOOK_IDS.length);
    expect(getSeries("xiyouji")?.bookCount).toBe(XIYOUJI_BOOK_IDS.length);
    expect(getPublishedBookCount("xiyouji")).toBe(XIYOUJI_BOOK_IDS.length);
    expect(getPublishedBooks("xiyouji").map((book) => book.id)).toEqual(
      XIYOUJI_BOOK_IDS,
    );

    let verifiedImageCount = 0;

    for (const [index, book] of books.entries()) {
      expect(book.id).toBe(XIYOUJI_BOOK_IDS[index]);
      expect(book.order).toBe(index + 1);
      expect(book.episodeNumber).toBe(XIYOUJI_EPISODE_NUMBERS[index]);
      expect(book.comingSoon).not.toBe(true);
      expect(book.pages).toHaveLength(book.id === "chang-an-gong-de-yuan-man" ? 14 : 8);
      expect(book.pages.every((page) => page.imageStatus === "complete")).toBe(
        true,
      );

      for (const page of book.pages) {
        const imageUrl = page.imageUrl;

        expect(page.zhText).toBeTruthy();
        expect(page.enText).toBeTruthy();
        expect(page.illustrationPrompt).toBeTruthy();
        expect(page.illustrationPrompt).not.toContain("[[");
        expect(imageUrl).toBe(
          libraryAssetUrl(`/library/xiyouji/${book.id}/${page.page}.webp`),
        );
        if (!imageUrl) {
          continue;
        }

        const imagePath = join(process.cwd(), "public", toLibraryAssetPath(imageUrl));
        const imageExists = existsSync(imagePath);

        expect(imageExists, `${imagePath} should exist`).toBe(true);
        if (!imageExists) {
          continue;
        }

        const imageStats = statSync(imagePath);
        expect(imageStats.isFile(), `${imagePath} should be a file`).toBe(true);
        expect(imageStats.size, `${imagePath} should not be empty`).toBeGreaterThan(
          0,
        );
        expect(
          imageStats.size,
          `${imagePath} should not exceed 300KB`,
        ).toBeLessThanOrEqual(MAX_LIBRARY_IMAGE_SIZE_BYTES);
        verifiedImageCount += 1;
      }
    }

    expect(verifiedImageCount).toBe((XIYOUJI_BOOK_IDS.length - 1) * 8 + 14);
  });

  it("keeps multipart books under one episode number and withdraws duplicate storylines", () => {
    const books = getSeriesBooks("xiyouji");
    const titlesById = new Map(books.map((book) => [book.id, book.title]));
    const episodeById = new Map(
      books.map((book) => [book.id, book.episodeNumber]),
    );

    expect(books).toHaveLength(64);
    expect(new Set(books.map((book) => book.episodeNumber)).size).toBe(60);
    expect(books.every((book) => !book.origin?.includes("补遗"))).toBe(true);
    expect(titlesById.get("mu-fa-du-dong-hai")).toBe(
      "拜师学艺·上篇：木筏渡东海",
    );
    expect(titlesById.get("san-geng-wu-an-hao")).toBe(
      "拜师学艺·中篇：三更悟暗号",
    );
    expect(titlesById.get("qi-shi-er-bian-lian-xi")).toBe(
      "拜师学艺·下篇：七十二变练习",
    );
    expect(titlesById.get("long-gong-shi-san-bao")).toBe(
      "龙宫借宝·上篇：试三宝",
    );
    expect(titlesById.get("ding-hai-shen-zhen-ren-zhu")).toBe(
      "龙宫借宝·下篇：定海神针认主",
    );
    expect(titlesById.get("gao-lao-zhuang-fen-xing-li")).toBe(
      "高老庄·下篇：分行李",
    );
    expect(episodeById.get("mu-fa-du-dong-hai")).toBe(2);
    expect(episodeById.get("san-geng-wu-an-hao")).toBe(2);
    expect(episodeById.get("qi-shi-er-bian-lian-xi")).toBe(2);
    expect(episodeById.get("long-gong-shi-san-bao")).toBe(3);
    expect(episodeById.get("ding-hai-shen-zhen-ren-zhu")).toBe(3);
    expect(episodeById.get("gao-lao-zhuang-yu-ba-jie")).toBe(12);
    expect(episodeById.get("gao-lao-zhuang-fen-xing-li")).toBe(12);

    for (const withdrawnId of [
      "bai-shi-xue-yi",
      "long-gong-jie-bao",
      "hua-guo-shan-chong-ju",
      "liu-sha-he-da-mu-pai",
      "wu-zhuang-guan-xiu-guo-zhi",
      "huo-yan-shan-liang-feng-lu",
    ]) {
      expect(getBook("xiyouji", withdrawnId)).toBeNull();
    }
  });

  it("publishes all sixty-three haoqi books with scientifically reviewed optimized images", () => {
    const books = getSeriesBooks("haoqi");
    const expectedIds = [...HAOQI_BOOK_IDS, ...haoqiBatchPlan.map(row => row[0])];
    expect(books).toHaveLength(expectedIds.length);
    expect(getSeries("haoqi")?.bookCount).toBe(expectedIds.length);
    expect(getPublishedBookCount("haoqi")).toBe(expectedIds.length);
    expect(getPublishedBooks("haoqi").map((book) => book.id)).toEqual(
      expectedIds,
    );

    let verifiedImageCount = 0;

    for (const [index, book] of books.entries()) {
      expect(book.id).toBe(expectedIds[index]);
      expect(book.comingSoon).not.toBe(true);
      expect(book.question).toMatch(/？$/);
      expect(book.pages).toHaveLength(index < 30 ? 8 : Number(haoqiBatchPlan[index - 30][2]));
      expect(book.pages.every((page) => page.imageStatus === "complete")).toBe(true);

      for (const page of book.pages) {
        const imageUrl = page.imageUrl;

        expect(page.zhText).toBeTruthy();
        expect(page.enText).toBeTruthy();
        expect(page.illustrationPrompt).toBeTruthy();
        expect(imageUrl).toBe(libraryAssetUrl(`/library/haoqi/${book.id}/${page.page}.webp`));
        if (!imageUrl) {
          continue;
        }

        const imagePath = join(process.cwd(), "public", toLibraryAssetPath(imageUrl));
        const imageExists = existsSync(imagePath);

        expect(imageExists, `${imagePath} should exist`).toBe(true);
        if (!imageExists) {
          continue;
        }

        const imageStats = statSync(imagePath);
        expect(imageStats.isFile(), `${imagePath} should be a file`).toBe(true);
        expect(imageStats.size, `${imagePath} should not be empty`).toBeGreaterThan(
          0,
        );
        expect(
          imageStats.size,
          `${imagePath} should not exceed 300KB`,
        ).toBeLessThanOrEqual(MAX_LIBRARY_IMAGE_SIZE_BYTES);
        verifiedImageCount += 1;
      }
    }

    expect(verifiedImageCount).toBe(30 * 8 + 344 + 180);
  });

  it("includes every published xiyouji and haoqi route in the sitemap", () => {
    const urls = sitemap().filter((entry) => !new URL(entry.url).pathname.startsWith("/en/")).map((entry) => entry.url);
    const xiyoujiUrls = urls.filter((url) => url.includes("/library/xiyouji/"));
    const xiyoujiUrlPrefix = xiyoujiUrls[0]?.replace(/\/[^/]+$/, "/") ?? "";
    const haoqiUrls = urls.filter((url) => url.includes("/library/haoqi/"));
    const haoqiUrlPrefix = haoqiUrls[0]?.replace(/\/[^/]+$/, "/") ?? "";

    expect(xiyoujiUrls).toEqual(
      XIYOUJI_BOOK_IDS.map((bookId) => `${xiyoujiUrlPrefix}${bookId}`),
    );
    expect(haoqiUrls).toEqual(
      [...HAOQI_BOOK_IDS, ...haoqiBatchPlan.map(row => row[0])].map((bookId) => `${haoqiUrlPrefix}${bookId}`),
    );
    expect(urls.some((url) => url.endsWith("/library/xiyouji"))).toBe(true);
    expect(urls.some((url) => url.endsWith("/library/haoqi"))).toBe(true);
  });
});

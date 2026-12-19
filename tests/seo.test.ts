import { describe, expect, it, vi } from "vitest";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import sitemap from "@/app/sitemap";
import { getAllSeries, getBook, getPublishedBooks, getSeries } from "@/lib/library";
import { legacyEnglishLibraryPath, libraryBookPath, librarySeriesPath } from "@/lib/library/paths";
import { bookDescription, bookMetadata, bookStructuredData, seriesMetadata, seriesStructuredData, ENGLISH_SERIES } from "@/lib/library/seo";
import { bookReadingCopy } from "@/lib/library/reading-copy";
import { homeMetadata, HOME_SHARE_IMAGE, homeSearchCopy, languageAlternates, pageMetadata, serializeJsonLd } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

describe("public SEO routes", () => {
  it("gives each homepage a localized description and a landscape share card", () => {
    for (const locale of ["zh", "en"] as const) {
      const metadata = homeMetadata(locale);
      const image = { url: HOME_SHARE_IMAGE, width: 1200, height: 630, alt: expect.any(String) };
      expect(metadata.title).toBe(homeSearchCopy(locale).title);
      expect(metadata.alternates?.canonical).toBe(locale === "zh" ? "/" : "/en");
      expect(metadata.openGraph).toMatchObject({ images: [image], title: metadata.title });
      expect(metadata.twitter).toMatchObject({ images: [image], card: "summary_large_image" });
    }
    expect(existsSync(join(process.cwd(), "public", HOME_SHARE_IMAGE))).toBe(true);
  });

  it("only advertises voice narration as available when family voice enrollment is enabled", () => {
    try {
      vi.stubEnv("NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED", "0");
      expect(homeMetadata("zh").title).toContain("声音克隆说明");
      expect(homeMetadata("en").title).toContain("Voice Cloning Guide");
      vi.stubEnv("NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED", "1");
      expect(homeMetadata("zh").title).toContain("与声音克隆 |");
      expect(homeMetadata("en").description).toContain("clone a family voice to narrate");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps language versions self canonical with reciprocal language links", () => {
    for (const locale of ["zh", "en"] as const) {
      const metadata = pageMetadata({ path: "/library/chengyu", title: "Stories", description: "Read together", locale, bilingual: true });
      expect(metadata.alternates?.canonical).toBe(locale === "en" ? "/en/library/chengyu" : "/library/chengyu");
      expect(metadata.alternates?.languages).toEqual(languageAlternates("/library/chengyu"));
      expect(metadata.openGraph).toMatchObject({ siteName: "StoryBloom", locale: locale === "en" ? "en_US" : "zh_CN", url: metadata.alternates?.canonical });
    }
    expect(pageMetadata({ path: "/", title: "Home", description: "Stories" }).alternates?.canonical).toBe("/");
    expect(pageMetadata({ path: "/install", title: "Install", description: "Guide", noindex: true }).robots).toEqual({ index: false, follow: true });
  });

  it("includes every published book in both languages, gifts and cover images without private routes", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);
    const entriesByPath = new Map(entries.map((entry) => [new URL(entry.url).pathname, entry]));
    for (const about of ["/about", "/en/about"]) {
      expect(entriesByPath.get(about)?.alternates?.languages?.en).toBe(toAbsoluteAppUrl("/en/about"));
    }
    expect(new Set(urls).size).toBe(urls.length);
    for (const slug of ["", "/summer-pocket", "/city-motors", "/joy-day", "/birthday-star", "/journey-to-the-west"]) {
      expect(urls.some((url) => new URL(url).pathname === `/gifts${slug}`)).toBe(true);
    }
    for (const series of getAllSeries()) {
      expect(ENGLISH_SERIES[series.id]).toBeDefined();
      const books = getPublishedBooks(series.id);
      const collection = entriesByPath.get(librarySeriesPath(series.id));
      expect(collection?.lastModified).toBeTruthy();
      expect(seriesMetadata(series, books).openGraph).toHaveProperty("images");
      for (const book of books) {
        const chinesePath = libraryBookPath(book);
        const englishPath = libraryBookPath(book, "en");
        const languages = {
          "zh-CN": toAbsoluteAppUrl(chinesePath),
          en: toAbsoluteAppUrl(englishPath),
          "x-default": toAbsoluteAppUrl(chinesePath),
        };
        for (const locale of ["zh", "en"] as const) {
          const entry = entriesByPath.get(libraryBookPath(book, locale));
          expect(entry, book.id).toBeDefined();
          expect(entry?.alternates?.languages).toEqual(languages);
          expect(entry?.images?.length).toBeGreaterThan(0);
        }
      }
    }
    expect(urls.some((url) => /\/(me|install|family|login|s)(\/|$)|\/library\/reading$/.test(new URL(url).pathname))).toBe(false);
    expect(urls.some((url) => legacyEnglishLibraryPath(new URL(url).pathname))).toBe(false);
  });

  it("gives every traffic story a distinct description and complete Book and breadcrumb data", () => {
    const books = getPublishedBooks("qiche");
    const descriptions = books.map((book) => bookDescription(book));
    expect(new Set(descriptions).size).toBe(books.length);
    for (const series of getAllSeries()) {
      const book = getPublishedBooks(series.id)[0];
      const metadata = bookMetadata(book, series);
      expect(metadata.alternates?.canonical).toBe(`/library/${series.id}/${book.id}`);
      const data = bookStructuredData(book, series);
      expect(data["@graph"][0]).toMatchObject({ "@type": "Book", url: expect.stringContaining(`/library/${series.id}/${book.id}`), description: expect.any(String), author: expect.any(Object), publisher: { name: "StoryBloom" } });
      expect(data["@graph"][1]).toHaveProperty("@type", "BreadcrumbList");
      expect(seriesStructuredData(series, getPublishedBooks(series.id))["@graph"][0]).toHaveProperty("@type", "CollectionPage");
    }
  });

  it.each(["jing-ye-si", "min-nong-qi-er", "chun-xiao", "jue-ju-liang-ge-huang-li", "deng-guan-que-lou"])(
    "provides one pinyin syllable per character for %s", (id) => {
      const book = getBook("tangshi", id)!;
      const copy = bookReadingCopy(book, "en")!;
      expect(copy.introduction).toMatch(/pinyin/i);
      expect(copy.pinyin?.map(line => line.split(" ").length)).toEqual(
        book.poem!.originalLines.map(line => line.replace(/[，。]/g, "").length),
      );
    },
  );

  it("keeps search summaries consistent with the targeted reading pages", () => {
    for (const [seriesId, id, locale, phrase] of [
      ["haoqi", "zhong-qiu-wei-shen-me-shang-yue-chi-yue-bing", "zh", "团圆"],
      ["xiyouji", "zhen-jia-mei-hou-wang", "en", "retelling"],
      ["chengyu", "yu-bang-xiang-zheng", "en", "fisherman"],
    ] as const) {
      const book = getBook(seriesId, id)!;
      const series = getSeries(seriesId)!;
      const metadata = bookMetadata(book, series, locale);
      expect(metadata.description).toContain(phrase);
      expect(metadata.description).toBe(bookReadingCopy(book, locale)?.introduction);
      expect(metadata.description).toBe(bookStructuredData(book, series, locale)["@graph"][0].description);
      expect(metadata.alternates?.canonical).toBe(libraryBookPath(book, locale));
    }
    const idioms = seriesMetadata(getSeries("chengyu")!, getPublishedBooks("chengyu"), "en");
    expect(idioms.title).toContain("Chengyu");
    expect(idioms.alternates?.canonical).toBe(legacyEnglishLibraryPath("/en/library/chengyu"));
  });

  it("matches the Min Nong search intent with the visible English introduction", () => {
    const book = getBook("tangshi", "min-nong-qi-er")!;
    const series = getSeries("tangshi")!;
    const metadata = bookMetadata(book, series, "en");
    const readingCopy = bookReadingCopy(book, "en")!;

    expect(metadata.title).toContain("Min Nong");
    expect(metadata.title).toContain("Hoeing the Fields at Noon");
    expect(readingCopy.heading).toContain("Hoeing the Fields at Noon");
    expect(metadata.description).toBe(readingCopy.introduction);
    expect(metadata.description).toContain("English translation");
    expect(metadata.alternates?.canonical).toBe("/en/library/tang-poems/hoeing-the-fields-at-noon");
    expect(bookStructuredData(book, series, "en")["@graph"][0].description).toBe(readingCopy.introduction);
  });

  it("describes the actual reading content on the other zero-click book pages", () => {
    const poem = getBook("tangshi", "jing-ye-si")!;
    const ambulance = getBook("qiche", "jiu-hu-che-zen-yang-zheng-fen-duo-miao")!;

    expect(bookMetadata(poem, getSeries("tangshi")!).title).toContain("古诗原文与英文翻译");
    expect(bookDescription(poem)).toContain("床前明月光");
    expect(bookDescription(ambulance)).toContain("警示灯");
    expect(bookMetadata(ambulance, getSeries("qiche")!, "en").title).toContain("Ambulances");
    expect(bookDescription(ambulance, "en")).toBe(bookReadingCopy(ambulance, "en")?.introduction);
  });

  it("ships a small real WebP cover and safely serializes script text", () => {
    const path = join(process.cwd(), "public/gift-books/summer-pocket/cover.webp");
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).size).toBeLessThan(200_000);
    const encoded = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(encoded).not.toContain("<");
    expect(JSON.parse(encoded).name).toBe("</script><script>alert(1)</script>");
  });
});

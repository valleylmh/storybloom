import { describe, expect, it } from "vitest";
import { compileEnglishIndex, englishSlug, reservedSlugs } from "../scripts/lib/library-english";

const old = { seriesId: "haoqi", id: "la-lian" };
const book = { seriesId: "haoqi", id: "yu", englishTitle: "Why Does It Rain?", englishSlug: "why-does-it-rain" };
const curated = { "haoqi/la-lian": { title: "How Does a Zipper Work?", slug: "how-does-a-zipper-work" } };

describe("English publication metadata", () => {
  it("builds readable URLs, including accents, punctuation and collisions", () => {
    expect(englishSlug("What's in Zoë’s Café & Garden?")).toBe("whats-in-zoes-cafe-and-garden");
    const used = reservedSlugs(curated, "haoqi");
    expect(englishSlug("How Does a Zipper Work?", used)).toBe("how-does-a-zipper-work-2");
    expect(englishSlug("La Lian", used)).toBe("la-lian-2");
  });

  it("adds new metadata without copying curated books or changing the URL on title edits", () => {
    const index = compileEnglishIndex([old, book], curated, {});
    expect(index).toEqual({ "haoqi/yu": { title: book.englishTitle, slug: book.englishSlug } });
    const updated = compileEnglishIndex([old,{...book,englishTitle:"Where Does Rain Come From?"}], curated,index);
    expect(updated["haoqi/yu"].slug).toBe(book.englishSlug);
    expect(() => compileEnglishIndex([old,{...book,englishSlug:"changed"}],curated,index)).toThrow("published URL");
  });

  it.each([
    { englishTitle: undefined, englishSlug: undefined },
    { englishTitle: "下雨了" }, { englishTitle: "Rain 雨" }, { englishTitle: "   " },
    { englishSlug: "Bad Slug" }, { englishSlug: "../bad" }, { englishSlug: "bad--slug" },
    { englishSlug: "how-does-a-zipper-work" }, { englishSlug: "la-lian" },
  ])("blocks incomplete, invalid or conflicting metadata %j", change => {
    expect(() => compileEnglishIndex([old,{...book,...change}],curated,{})).toThrow("haoqi/yu");
  });

  it("rejects duplicate IDs and stale entries, but scopes URLs to each series", () => {
    expect(() => compileEnglishIndex([book,book],{},{})).toThrow("duplicate book ID");
    expect(() => compileEnglishIndex([],curated,{})).toThrow("stale");
    expect(() => compileEnglishIndex([],{},curated)).toThrow("stale");
    expect(Object.keys(compileEnglishIndex([book,{...book,seriesId:"other"}],{},{}))).toHaveLength(2);
  });
});

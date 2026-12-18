import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as getLlmsTxt } from "@/app/llms.txt/route";
import { GET as getLlmsFullTxt } from "@/app/llms-full.txt/route";
import robots from "@/app/robots";
import { getPublishedBookCount } from "@/lib/library";
import { buildFaqJsonLd, getAboutFaq } from "@/lib/seo-geo";

describe("SEO & GEO endpoints and structured data", () => {
  it("serves concise, catalog-backed /llms.txt with live book count and core URLs", async () => {
    const res = getLlmsTxt();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    const totalBooks = getPublishedBookCount();
    expect(text).toContain("# StoryBloom");
    expect(text).toContain(`${totalBooks}`);
    expect(text).toContain("/en/library");
    expect(text).toContain("/llms-full.txt");
    expect(text).toContain("https://github.com/valleylmh/storybloom");
  });

  it("serves expanded /llms-full.txt with all 8 series, topics, and bilingual FAQs", async () => {
    const res = getLlmsFullTxt();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("## Parenting Scenarios & Reading Themes");
    expect(text).toContain("## Representative Books by Series");
    expect(text).toContain("Chinese Idiom Stories for Kids");
    expect(text).toContain("Journey to the West for Kids");
    expect(text).toContain("## Frequently Asked Questions (English)");
    expect(text).toContain("## 常见问题 (Chinese)");
  });

  it("explicitly allows major AI search crawlers in robots.ts while protecting /api/", () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    const agents = rules.map((rule) => rule.userAgent);
    expect(agents).toContain("*");
    expect(agents).toContain("OAI-SearchBot");
    expect(agents).toContain("ChatGPT-User");
    expect(agents).toContain("PerplexityBot");
    expect(agents).toContain("Claude-SearchBot");
    expect(agents).toContain("Google-Extended");
    for (const rule of rules) {
      expect(rule.disallow).toContain("/api/");
    }
  });

  it("builds valid bilingual FAQPage JSON-LD matching visible About FAQs", () => {
    for (const locale of ["zh", "en"] as const) {
      const items = getAboutFaq(locale);
      expect(items.length).toBeGreaterThanOrEqual(5);
      const schema = buildFaqJsonLd(locale);
      expect(schema["@type"]).toBe("FAQPage");
      expect(schema.mainEntity).toHaveLength(items.length);
      expect(schema.mainEntity[0].name).toBe(items[0].question);
      expect(schema.mainEntity[0].acceptedAnswer.text).toBe(items[0].answer);
    }
  });

  it("preserves a clean plain-text /en/library crawl link in desktop Footer", () => {
    const footer = readFileSync(
      path.join(process.cwd(), "src/components/layout/Footer.tsx"),
      "utf8",
    );
    expect(footer).toContain('href={english ? "/library" : "/en/library"}');
    expect(footer).not.toContain("LocaleToggle");
  });
});

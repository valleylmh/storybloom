import type { MetadataRoute } from "next";
import { toAbsoluteAppUrl } from "@/lib/site-url";

const AI_SEARCH_BOTS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "PerplexityBot",
  "Claude-SearchBot",
  "ClaudeBot",
  "Google-Extended",
] as const;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/"],
      },
      ...AI_SEARCH_BOTS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: ["/api/"],
      })),
    ],
    sitemap: [
      toAbsoluteAppUrl("/sitemap.xml"),
      toAbsoluteAppUrl("/inspiration/sitemap.xml"),
    ],
  };
}

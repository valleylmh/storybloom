import type { Metadata } from "next";
import { isFamilyVoiceCloningEnabled } from "@/lib/family-voice";
import { toAbsoluteAppUrl } from "@/lib/site-url";

export const SITE_NAME = "StoryBloom";
export const DEFAULT_SHARE_IMAGE = "/gift-books/summer-pocket/cover.webp";
export const HOME_SHARE_IMAGE = "/social/storybloom-home.webp";
export const PROJECT_REPOSITORY = "https://github.com/valleylmh/storybloom";
export type SiteLocale = "zh" | "en";

export function homeSearchCopy(locale: SiteLocale) {
  const voiceEnabled = isFamilyVoiceCloningEnabled();
  if (locale === "en") {
    return {
      title: voiceEnabled
        ? "AI Storybooks, Bedtime Audio, Family Memories & Voice Cloning | StoryBloom"
        : "AI Storybooks, Bedtime Audio, Family Memories & Voice Cloning Guide | StoryBloom",
      description: voiceEnabled
        ? "Make bilingual picture books from family memories. Listen to free bedtime stories or, with permission, clone a family voice to narrate your storybook video."
        : "Make bilingual picture books from family memories, listen to free bedtime stories, and learn about family voice cloning and recording permissions.",
    };
  }
  return {
    title: voiceEnabled
      ? "AI 儿童绘本生成、睡前听绘本、家庭成长记录与声音克隆 | StoryBloom"
      : "AI 儿童绘本生成、睡前听绘本、家庭成长记录与声音克隆说明 | StoryBloom",
    description: voiceEnabled
      ? "把家庭成长记录写成有插画的中英双语儿童绘本。睡前可以免费听成语、唐诗和科普故事，也可以在获得授权后克隆家人的声音，为自己的绘本视频配旁白。"
      : "把家庭成长记录写成有插画的中英双语儿童绘本。睡前免费听成语、唐诗和科普故事，还可了解家人声音克隆的用途，以及录音需要哪些授权。",
  };
}

export function homeMetadata(locale: SiteLocale) {
  return pageMetadata({
    path: "/", locale, bilingual: true,
    ...homeSearchCopy(locale),
    image: {
      url: HOME_SHARE_IMAGE, width: 1200, height: 630,
      alt: locale === "zh" ? "StoryBloom 标志旁，孩子牵着妈妈的手指向天空" : "A child holds her mother's hand and points at the sky beside the StoryBloom logo",
    },
  });
}

export function localizedPath(path: string, locale: SiteLocale) {
  return locale === "en" ? (path === "/" ? "/en" : `/en${path}`) : path;
}

export function languageAlternates(path: string, englishPath = localizedPath(path, "en")) {
  return { "zh-CN": path, en: englishPath, "x-default": path };
}

// Keep canonicals at the page level: Next replaces nested metadata objects.
export function pageMetadata({
  path, title, description, image = DEFAULT_SHARE_IMAGE,
  locale = "zh", bilingual = false, englishPath, type = "website", noindex = false,
}: {
  path: string;
  title: string;
  description: string;
  image?: string | { url: string; width: number; height: number; alt: string };
  locale?: SiteLocale;
  bilingual?: boolean;
  englishPath?: string;
  type?: "website" | "article";
  noindex?: boolean;
}): Metadata {
  const languages = languageAlternates(path, englishPath);
  const url = locale === "en" ? languages.en : languages["zh-CN"];
  const shareImage = typeof image === "string" ? { url: image, alt: title } : image;
  return {
    title,
    description,
    alternates: {
      canonical: url,
      ...(bilingual ? { languages } : {}),
    },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title, description, url, siteName: SITE_NAME,
      locale: locale === "en" ? "en_US" : "zh_CN",
      ...(bilingual ? { alternateLocale: locale === "en" ? "zh_CN" : "en_US" } : {}),
      type,
      images: [shareImage],
    },
    twitter: { card: "summary_large_image", title, description, images: [shareImage] },
  };
}

export function breadcrumbs(items: Array<{ name: string; path: string }>) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem", position: index + 1, name: item.name,
      item: toAbsoluteAppUrl(item.path),
    })),
  };
}

export function serializeJsonLd(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

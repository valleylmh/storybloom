import type { LibraryBook, LibrarySeries } from "@/types/library";
import { libraryAssetUrl } from "@/lib/library-assets";
import stories from "./shanhaijing.json";

const coverFor = (story: typeof stories[number]) =>
  libraryAssetUrl(`/library/shanhaijing/${story.id}/${story.coverPage}.webp`);

export const SHANHAIJING_SERIES: LibrarySeries = {
  id: "shanhaijing",
  title: "山海经",
  subtitle: "走进山海，遇见会唱歌的奇兽",
  description: "从《山海经》里的山川与奇兽出发，用中英双语动画绘本，陪孩子听山谷的回声，发现古老神话里的自然奥秘。",
  coverImage: coverFor(stories[0]),
  accent: "#387264",
  ageRange: "5–8 岁",
  bookCount: stories.length,
};

export const SHANHAIJING_BOOKS: LibraryBook[] = stories.map((story, index) => ({
  id: story.id,
  coverImage: coverFor(story),
  coverPage: story.coverPage,
  seriesId: SHANHAIJING_SERIES.id,
  title: story.title,
  subtitle: story.subtitle,
  origin: story.source,
  moral: story.parentQuestion,
  ageLabel: SHANHAIJING_SERIES.ageRange,
  publishedAt: "2026-12-30",
  order: index + 1,
  metadata: { personalizationEnabled: false, tags: story.tags },
  pages: story.pages.map(({ page, zh, en }) => ({
    page,
    zhText: zh,
    enText: en,
    illustrationPrompt: zh,
    imageUrl: libraryAssetUrl(`/library/shanhaijing/${story.id}/${page}.webp`),
    imageStatus: "complete",
    animatedIllustration: true,
  })),
}));

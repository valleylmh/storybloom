import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { getLibraryContentId } from "./content-id";
import { libraryBookPath } from "@/lib/library/paths";
import { seriesCopy } from "@/lib/library/seo";
import { getBookTopics } from "@/lib/library/topics";
import type { BookAgentCatalogEntry } from "./book-agent-catalog";

export function buildCatalogIndex(): BookAgentCatalogEntry[] {
  const entries: BookAgentCatalogEntry[] = [];
  for (const series of getAllSeries()) {
    const englishSeriesTitle = seriesCopy(series, "en").title;
    for (const book of getPublishedBooks(series.id)) {
      const summary = createLibraryBookSummary(series, book);
      const englishTitle = bookEnglishTitle(book);
      const topics = getBookTopics(book);
      const topicNames = topics.map((topic) => topic.name);
      const tags = Array.from(
        new Set([...summary.metadata.tags, ...topicNames]),
      );

      const searchParts = [
        summary.searchText,
        englishTitle,
        englishSeriesTitle,
        book.ageLabel,
        ...topics.flatMap((topic) => [topic.name, topic.searchLabel, topic.heading]),
        book.parentGuide?.reminder,
        ...(book.parentGuide?.questions ?? []),
      ];

      entries.push({
        id: book.id,
        contentId: summary.contentId,
        seriesId: series.id,
        seriesTitle: series.title,
        englishSeriesTitle,
        title: book.title,
        englishTitle,
        subtitle: book.subtitle,
        href: libraryBookPath(book, "zh"),
        enHref: libraryBookPath(book, "en"),
        ...(summary.coverImage ? { coverImage: summary.coverImage } : {}),
        ageRange: summary.metadata.ageRange,
        ageLabel: book.ageLabel,
        estimatedMinutes: summary.metadata.estimatedMinutes,
        bedtimeSuitable: summary.metadata.bedtimeSuitable,
        tags,
        topicNames,
        ...(book.moral?.zh ? { moral: book.moral.zh } : {}),
        ...(book.moral?.en ? { englishMoral: book.moral.en } : {}),
        ...(book.parentGuide?.goal ? { parentGuideGoal: book.parentGuide.goal } : {}),
        ...(book.parentGuide?.questions?.[0]
          ? { parentGuideQuestion: book.parentGuide.questions[0] }
          : {}),
        ...(book.parentGuide?.reminder
          ? { parentGuideReminder: book.parentGuide.reminder }
          : {}),
        ...(book.parentGuide?.ageTips
          ? { parentGuideAgeTips: book.parentGuide.ageTips }
          : {}),
        searchText: searchParts.filter(Boolean).join(" ").toLowerCase(),
      });
    }
  }
  return entries;
}

// The Worker only needs published titles and valid page numbers for feedback.
export function buildFeedbackIndex() {
  return Object.fromEntries(getAllSeries().flatMap(series =>
    getPublishedBooks(series.id).map(book => [
      getLibraryContentId(book),
      { title: book.title, href: libraryBookPath(book), pages: book.pages.map(page => page.page) },
    ] as const)
  ));
}

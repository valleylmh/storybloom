import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { getEnglishBookTopics } from "@/lib/library/english-topics";
import { libraryBookPath, librarySeriesPath } from "@/lib/library/paths";
import { seriesCopy } from "@/lib/library/seo";
import { getBookTopics } from "@/lib/library/topics";
import type { WaitingSeries } from "@/lib/library/waiting-recommendations";

export const dynamic = "force-static";

export function GET() {
  const catalog: WaitingSeries[] = getAllSeries().map(series => ({
    id: series.id, title: series.title, enTitle: seriesCopy(series, "en").title,
    href: librarySeriesPath(series.id), enHref: librarySeriesPath(series.id, "en"),
    books: getPublishedBooks(series.id).map(book => {
      const summary = createLibraryBookSummary(series, book);
      const topics = [...getBookTopics(book), ...getEnglishBookTopics(book)];
      const firstPage = book.pages[0];
      return {
        title: book.title, enTitle: bookEnglishTitle(book),
        href: summary.href, enHref: libraryBookPath(book, "en"), cover: summary.coverImage,
        featured: summary.metadata.featured,
        topics: topics.map(topic => topic.id),
        keywords: [book.subtitle, book.question, book.poem?.author, ...summary.metadata.tags,
          ...topics.filter(t => t.startWith === `${series.id}/${book.id}`).map(t =>
            "searchLabel" in t ? t.searchLabel : t.name)].filter(Boolean).join(" "),
        description: [summary.searchText, firstPage?.zhText, firstPage?.enText,
          ...topics.map(t => t.name)].filter(Boolean).join(" "),
      };
    }),
  })).filter(series => series.books.length > 0);
  return Response.json(catalog);
}

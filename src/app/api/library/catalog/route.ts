import { getAllSeries, getPublishedBooks } from "@/lib/library";
import {
  createLibraryBookSummary,
  getBookEnglishSubtitle,
  getSeriesEnglishTitle,
  getSubseriesEnglishTitle,
} from "@/lib/library/catalog";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { getAllTopics, getTopicEnglishName } from "@/lib/library/topics";
import { getLibraryContentId } from "@/lib/library/content-id";

export const dynamic = "force-static";

// Public card data only. Reading history and queries never leave the device.
export function GET() {
  const topics = getAllTopics();
  return Response.json(getAllSeries().flatMap(series =>
    getPublishedBooks(series.id).map(book => {
      const id = getLibraryContentId(book);
      const matchedTopics = topics.filter(topic => topic.bookIds.includes(id));
      const searchText = [
        bookEnglishTitle(book),
        getBookEnglishSubtitle(book),
        getSeriesEnglishTitle(series.id, series.title),
        book.poem?.author,
        book.poem?.originalLines.join(" "),
        book.subseries?.title,
        getSubseriesEnglishTitle(book.subseries),
        ...matchedTopics.flatMap(topic => [
          topic.name,
          getTopicEnglishName(topic.id, topic.name),
        ]),
      ].filter(Boolean).join(" ");
      return createLibraryBookSummary(series, book, searchText);
    }),
  ));
}

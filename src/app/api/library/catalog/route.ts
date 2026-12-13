import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { getAllTopics } from "@/lib/library/topics";
import { getLibraryContentId } from "@/lib/library/content-id";

export const dynamic = "force-static";

// Public card data only. Reading history and queries never leave the device.
export function GET() {
  const topics = getAllTopics();
  return Response.json(getAllSeries().flatMap(series =>
    getPublishedBooks(series.id).map(book => {
      const id = getLibraryContentId(book);
      const searchText = [
        book.poem?.author, book.poem?.originalLines.join(" "), book.subseries?.title,
        ...topics.filter(topic => topic.bookIds.includes(id)).map(topic => topic.name),
      ].filter(Boolean).join(" ");
      return createLibraryBookSummary(series, book, searchText);
    }),
  ));
}

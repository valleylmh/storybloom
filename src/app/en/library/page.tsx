import JsonLd from "@/components/seo/JsonLd";
import LibraryCatalogExperience, {
  LibraryCatalogBottom,
} from "@/components/library/LibraryCatalogExperience";
import styles from "@/components/library/LibraryHome.module.css";
import { getPublishedBookCount } from "@/lib/library";
import { getLibraryIndexPageData } from "@/lib/library/index-page-data";
import { librarySeriesPath } from "@/lib/library/paths";
import { libraryBreadcrumbs, seriesCopy } from "@/lib/library/seo";
import { pageMetadata } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

const PUBLISHED_BOOK_COUNT = getPublishedBookCount();

export const metadata = pageMetadata({
  path: "/library",
  locale: "en",
  bilingual: true,
  title: `${PUBLISHED_BOOK_COUNT} Free Bilingual Chinese-English Picture Books & Bedtime Audio | StoryBloom`,
  description: `Read and listen to ${PUBLISHED_BOOK_COUNT} free illustrated Chinese-English picture books for kids ages 3-8: idioms, proverbs, Tang poems, Journey to the West, science, city vehicles, and everyday stories—with bedtime sleep timer, AI Book Finder, and 16:9 flipbook video export.`,
});

export default function EnglishLibraryPage() {
  const {
    series,
    books,
    highlights,
    topics,
    seriesSummaries,
    upcomingSummaries,
  } = getLibraryIndexPageData();

  return (
    <main
      className={`library-page library-index-page ${styles.library}`}
      lang="en"
    >
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: "StoryBloom Picture Book Library",
              url: toAbsoluteAppUrl("/en/library"),
              inLanguage: "en",
              mainEntity: {
                "@type": "ItemList",
                numberOfItems: series.length,
                itemListElement: series.map((item, index) => ({
                  "@type": "ListItem",
                  position: index + 1,
                  name: seriesCopy(item, "en").title,
                  url: toAbsoluteAppUrl(librarySeriesPath(item.id, "en")),
                })),
              },
            },
            libraryBreadcrumbs(undefined, undefined, "en"),
          ],
        }}
      />
      <LibraryCatalogExperience
        highlights={highlights}
        topics={topics}
        books={books}
        series={seriesSummaries}
      />
      <LibraryCatalogBottom upcoming={upcomingSummaries} />
    </main>
  );
}

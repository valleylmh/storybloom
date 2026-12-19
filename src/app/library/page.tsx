import JsonLd from "@/components/seo/JsonLd";
import { pageMetadata } from "@/lib/seo";
import { libraryBreadcrumbs } from "@/lib/library/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";
import LibraryCatalogExperience, {
  LibraryCatalogBottom,
} from "@/components/library/LibraryCatalogExperience";
import styles from "@/components/library/LibraryHome.module.css";
import { getPublishedBookCount } from "@/lib/library";
import { getLibraryIndexPageData } from "@/lib/library/index-page-data";

const PUBLISHED_BOOK_COUNT = getPublishedBookCount();
const HAS_PUBLISHED_BOOKS = PUBLISHED_BOOK_COUNT > 0;

export const metadata = pageMetadata({
  path: "/library",
  bilingual: true,
  title: HAS_PUBLISHED_BOOKS
    ? `绘本馆 | ${PUBLISHED_BOOK_COUNT} 本免费中英双语有声儿童绘本在线阅读与睡前听书 - StoryBloom`
    : "绘本馆 | 中英双语儿童绘本即将上线 - StoryBloom",
  description: HAS_PUBLISHED_BOOKS
    ? `StoryBloom 绘本馆免费提供 ${PUBLISHED_BOOK_COUNT} 本中英双语有声儿童绘本：涵盖成语故事、谚语故事、唐诗入画、西游记、自然科普、城市汽车与日常生活，支持睡前定时听书、AI 选书助手、家人声音克隆与 16:9 绘本视频导出，适合 3-8 岁亲子共读。`
    : "StoryBloom 绘本馆：成语故事、谚语故事、唐诗启蒙、经典名著、自然科普、城市汽车与日常生活等系列化中英双语绘本，免费在线阅读，适合 4-8 岁亲子共读。",
});

export default function LibraryPage() {
  const {
    series,
    books,
    highlights,
    topics,
    seriesSummaries,
    upcomingSummaries,
  } = getLibraryIndexPageData();

  return (
    <main className={`library-page library-index-page ${styles.library}`}>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: "StoryBloom 绘本馆",
              url: toAbsoluteAppUrl("/library"),
              mainEntity: {
                "@type": "ItemList",
                numberOfItems: series.length,
                itemListElement: series.map((item, index) => ({
                  "@type": "ListItem",
                  position: index + 1,
                  name: item.title,
                  url: toAbsoluteAppUrl(`/library/${item.id}`),
                })),
              },
            },
            libraryBreadcrumbs(),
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

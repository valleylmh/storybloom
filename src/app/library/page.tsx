import JsonLd from "@/components/seo/JsonLd";
import { pageMetadata } from "@/lib/seo";
import { libraryBreadcrumbs } from "@/lib/library/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";
import Link from "@/components/library/LibraryLink";
import LibraryCatalogExperience from "@/components/library/LibraryCatalogExperience";
import { getLibraryChineseAudio } from "@/lib/library-book-audio";
import styles from "@/components/library/LibraryHome.module.css";
import {
  getAllSeries,
  getPublishedBookCount,
  getBook,
  getPublishedBooks,
  getSeries,
  getUpcomingSeries,
} from "@/lib/library";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { getAllTopics, topicPath } from "@/lib/library/topics";

// Use the published illustration and the verified first page of the existing narration.
const picks = [
  ["haoqi/ying-huo-chong-wei-shen-me-hui-fa-guang", "草丛里，一盏盏小灯笼亮了起来。它们在和谁说话呢？"],
  ["richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma", "窗帘旁的影子越来越长，安安把小熊抱得更紧了。"],
  ["sanzijing/feng-zheng-deng-yi-zhen-feng", "蓝燕子想飞上天，宁宁却得先学会等一阵风。"],
] as const;

const PUBLISHED_BOOK_COUNT = getPublishedBookCount();
const HAS_PUBLISHED_BOOKS = PUBLISHED_BOOK_COUNT > 0;

export const metadata = pageMetadata({
  path: "/library", bilingual: true,
  title: HAS_PUBLISHED_BOOKS ? "绘本馆 | 免费中英双语儿童绘本在线阅读 - StoryBloom" : "绘本馆 | 中英双语儿童绘本即将上线 - StoryBloom",
  description: "StoryBloom 绘本馆：成语故事、谚语故事、唐诗启蒙、经典名著、自然科普、城市汽车与日常生活等系列化中英双语绘本，免费在线阅读，适合 4-8 岁亲子共读。",
});

export default function LibraryPage() {
  const series = getAllSeries();
  const upcoming = getUpcomingSeries();
  // Render each visible row and the faded preview. Fetch the rest on demand.
  const books = series.flatMap(item =>
    getPublishedBooks(item.id).slice(0, 8).map(book => createLibraryBookSummary(item, book, "")),
  );
  const highlights = picks.flatMap(([key, description]) => {
    const [seriesId, bookId] = key.split("/");
    const item = getSeries(seriesId);
    const book = getBook(seriesId, bookId);
    if (!item || !book) return [];
    const summary = createLibraryBookSummary(item, book, "");
    if (summary.comingSoon || !summary.coverImage) return [];
    const audio = getLibraryChineseAudio(book.seriesId, book.id, book.pages);
    return [{
      title: book.title, href: summary.href, cover: summary.coverImage, description,
      age: summary.metadata.ageRange, minutes: summary.metadata.estimatedMinutes,
      series: summary.seriesTitle,
      ...(audio ? { audio: { url: audio.url, end: audio.pageStarts[1] ?? audio.duration } } : {}),
    }];
  });
  const allTopics = getAllTopics();
  const topics = allTopics.map(topic => ({
    name: topic.name, group: topic.group, href: topicPath(topic),
  }));
  return (
    <main className={`library-page library-index-page ${styles.library}`}>
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [
        { "@type": "CollectionPage", name: "StoryBloom 绘本馆", url: toAbsoluteAppUrl("/library"), mainEntity: { "@type": "ItemList", numberOfItems: series.length, itemListElement: series.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.title, url: toAbsoluteAppUrl(`/library/${item.id}`) })) } },
        libraryBreadcrumbs(),
      ] }} />
      <LibraryCatalogExperience
        highlights={highlights}
        topics={topics}
        books={books}
        series={series.map((item) => ({
          id: item.id,
          title: item.title,
          subtitle: item.subtitle,
          bookCount: item.bookCount,
        }))}
      />

      {upcoming.length > 0 && <section className="library-catalog" aria-label="即将上线绘本">
        {upcoming.map((item) => (
          <section
            key={item.id}
            className="library-series-section library-series-section-upcoming"
            aria-labelledby={`library-series-${item.id}`}
          >
            <header
              className="library-series-section-header"
            >
              <h2 id={`library-series-${item.id}`}>{item.title}</h2>
              <span className="library-series-count">敬请期待</span>
            </header>
          </section>
        ))}
      </section>}

      <section className="library-cta" aria-label="生成专属绘本">
        <h2>想要一本以孩子为主角的绘本？</h2>
        <p>写下孩子的名字和一个小心愿，几分钟生成一本专属中英双语绘本。</p>
        <Link href="/" className="library-cta-btn">
          免费生成专属绘本
        </Link>
      </section>
    </main>
  );
}

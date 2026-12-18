import JsonLd from "@/components/seo/JsonLd";
import { pageMetadata } from "@/lib/seo";
import { libraryBreadcrumbs } from "@/lib/library/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";
import LibraryCatalogExperience, {
  LibraryCatalogBottom,
} from "@/components/library/LibraryCatalogExperience";
import { getLibraryBookAudio } from "@/lib/library-book-audio";
import styles from "@/components/library/LibraryHome.module.css";
import {
  getAllSeries,
  getPublishedBookCount,
  getBook,
  getPublishedBooks,
  getSeries,
  getUpcomingSeries,
} from "@/lib/library";
import {
  createLibraryBookSummary,
  getSeriesEnglishTitle,
} from "@/lib/library/catalog";
import { getAllTopics, getTopicEnglishName, topicPath } from "@/lib/library/topics";

// Use the published illustration and the verified first page of the existing narration.
const picks = [
  [
    "haoqi/ying-huo-chong-wei-shen-me-hui-fa-guang",
    "草丛里，一盏盏小灯笼亮了起来。它们在和谁说话呢？",
    "Tiny glowing lanterns flicker across the grass. Who are they calling out to?",
  ],
  [
    "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
    "窗帘旁的影子越来越长，安安把小熊抱得更紧了。",
    "The shadow by the curtain grows longer, and An'an hugs his little bear even tighter.",
  ],
  [
    "sanzijing/feng-zheng-deng-yi-zhen-feng",
    "蓝燕子想飞上天，宁宁却得先学会等一阵风。",
    "The blue swallow kite longs for the sky, and Ningning learns to wait for just the right breeze.",
  ],
] as const;

const PUBLISHED_BOOK_COUNT = getPublishedBookCount();
const HAS_PUBLISHED_BOOKS = PUBLISHED_BOOK_COUNT > 0;

export const metadata = pageMetadata({
  path: "/library", bilingual: true,
  title: HAS_PUBLISHED_BOOKS
    ? `绘本馆 | ${PUBLISHED_BOOK_COUNT} 本免费中英双语有声儿童绘本在线阅读与睡前听书 - StoryBloom`
    : "绘本馆 | 中英双语儿童绘本即将上线 - StoryBloom",
  description: HAS_PUBLISHED_BOOKS
    ? `StoryBloom 绘本馆免费提供 ${PUBLISHED_BOOK_COUNT} 本中英双语有声儿童绘本：涵盖成语故事、谚语故事、唐诗入画、西游记、自然科普、城市汽车与日常生活，支持睡前定时听书、AI 选书助手、家人声音克隆与 16:9 绘本视频导出，适合 3-8 岁亲子共读。`
    : "StoryBloom 绘本馆：成语故事、谚语故事、唐诗启蒙、经典名著、自然科普、城市汽车与日常生活等系列化中英双语绘本，免费在线阅读，适合 4-8 岁亲子共读。",
});

export default function LibraryPage() {
  const series = getAllSeries();
  const upcoming = getUpcomingSeries();
  // Render each visible row and the faded preview. Fetch the rest on demand.
  const books = series.flatMap(item =>
    getPublishedBooks(item.id).slice(0, 8).map(book => createLibraryBookSummary(item, book, "")),
  );
  const highlights = picks.flatMap(([key, description, enDescription]) => {
    const [seriesId, bookId] = key.split("/");
    const item = getSeries(seriesId);
    const book = getBook(seriesId, bookId);
    if (!item || !book) return [];
    const summary = createLibraryBookSummary(item, book, "");
    if (summary.comingSoon || !summary.coverImage) return [];
    const bookAudio = getLibraryBookAudio(book.seriesId, book.id, book.pages);
    const audio = bookAudio.chineseAudio;
    const enAudio = bookAudio.englishAudio;
    return [{
      title: book.title,
      enTitle: summary.enTitle,
      href: summary.href,
      cover: summary.coverImage,
      description,
      enDescription,
      age: summary.metadata.ageRange,
      minutes: summary.metadata.estimatedMinutes,
      series: summary.seriesTitle,
      enSeries: summary.enSeriesTitle,
      ...(audio ? { audio: { url: audio.url, end: audio.pageStarts[1] ?? audio.duration } } : {}),
      ...(enAudio ? { enAudio: { url: enAudio.url, end: enAudio.pageStarts[1] ?? enAudio.duration } } : {}),
    }];
  });
  const allTopics = getAllTopics();
  const topics = allTopics.map(topic => ({
    name: topic.name,
    enName: getTopicEnglishName(topic.id, topic.name),
    group: topic.group,
    href: topicPath(topic),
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

      <LibraryCatalogBottom
        upcoming={upcoming.map((item) => ({
          id: item.id,
          title: item.title,
          enTitle: getSeriesEnglishTitle(item.id, item.title),
        }))}
      />
    </main>
  );
}

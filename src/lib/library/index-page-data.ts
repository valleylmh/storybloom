import { getLibraryBookAudio } from "@/lib/library-book-audio";
import {
  getAllSeries,
  getBook,
  getPublishedBooks,
  getSeries,
  getUpcomingSeries,
} from "@/lib/library";
import {
  createLibraryBookSummary,
  getSeriesEnglishTitle,
} from "@/lib/library/catalog";
import {
  getAllTopics,
  getTopicEnglishName,
  topicPath,
} from "@/lib/library/topics";

// Use the published illustration and the verified first page of the existing narration.
const PICKS = [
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

export function getLibraryIndexPageData() {
  const series = getAllSeries();
  const upcoming = getUpcomingSeries();
  // Render each visible row and the faded preview. Fetch the rest on demand.
  const books = series.flatMap((item) =>
    getPublishedBooks(item.id)
      .slice(0, 8)
      .map((book) => createLibraryBookSummary(item, book, "")),
  );
  const highlights = PICKS.flatMap(([key, description, enDescription]) => {
    const [seriesId, bookId] = key.split("/");
    const item = getSeries(seriesId);
    const book = getBook(seriesId, bookId);
    if (!item || !book) return [];
    const summary = createLibraryBookSummary(item, book, "");
    if (summary.comingSoon || !summary.coverImage) return [];
    const bookAudio = getLibraryBookAudio(book.seriesId, book.id, book.pages);
    const audio = bookAudio.chineseAudio;
    const enAudio = bookAudio.englishAudio;
    return [
      {
        title: book.title,
        enTitle: summary.enTitle,
        href: summary.href,
        cover: summary.coverImage,
        description,
        enDescription,
        enSample: book.pages[0]?.enText.trim(),
        age: summary.metadata.ageRange,
        minutes: summary.metadata.estimatedMinutes,
        series: summary.seriesTitle,
        enSeries: summary.enSeriesTitle,
        ...(audio
          ? { audio: { url: audio.url, end: audio.pageStarts[1] ?? audio.duration } }
          : {}),
        ...(enAudio
          ? { enAudio: { url: enAudio.url, end: enAudio.pageStarts[1] ?? enAudio.duration } }
          : {}),
      },
    ];
  });
  const allTopics = getAllTopics();
  const topics = allTopics.map((topic) => ({
    name: topic.name,
    enName: getTopicEnglishName(topic.id, topic.name),
    group: topic.group,
    href: topicPath(topic),
  }));

  return {
    series,
    books,
    highlights,
    topics,
    seriesSummaries: series.map((item) => ({
      id: item.id,
      title: item.title,
      subtitle: item.subtitle,
      bookCount: item.bookCount,
    })),
    upcomingSummaries: upcoming.map((item) => ({
      id: item.id,
      title: item.title,
      enTitle: getSeriesEnglishTitle(item.id, item.title),
    })),
  };
}

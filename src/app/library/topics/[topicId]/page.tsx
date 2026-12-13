import type { Metadata } from "next";
import Image from "next/image";
import { BookOpenText } from "@phosphor-icons/react/dist/ssr/BookOpenText";
import { BookmarkSimple } from "@phosphor-icons/react/dist/ssr/BookmarkSimple";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr/ArrowRight";
import { CaretDown } from "@phosphor-icons/react/dist/ssr/CaretDown";
import LibraryLink from "@/components/library/LibraryLink";
import LibraryScrollRestorer from "@/components/library/LibraryScrollRestorer";
import LibraryFavoriteButton from "@/components/library/LibraryFavoriteButton";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { libraryBookPath } from "@/lib/library/paths";
import { TopicGrid, TopicNav } from "../TopicGrid";
import TopicShelf from "../TopicShelf";
import styles from "../Topics.module.css";
import { notFound } from "next/navigation";
import JsonLd from "@/components/seo/JsonLd";
import { bookCover } from "@/lib/library/seo";
import { topicStructuredData } from "@/lib/library/topic-seo";
import { getAllTopics, getTopic, getTopicReadingOrder, topicPath } from "@/lib/library/topics";
import { pageMetadata } from "@/lib/seo";
import { storyCreationHref } from "@/lib/story-creation-url";

type Params = { topicId: string };

const introductions: Record<string, string> = {
  "ru-yuan-shi-ying": "从早晨的第一声再见，读到放学时的拥抱。",
  "you-xiao-xian-jie": "背起小书包，看看小学里有什么新鲜事。",
  "pa-hei-dan-xiao": "把藏在黑暗里的小小担心，讲给身边的人听。",
  "qing-xu-guan-li": "生气的时候，小手、眼泪和心里的话可以去哪里？",
  "er-bao-bi-jiao": "家里多了一个小宝贝，我还是你的宝贝吗？",
  "jiao-peng-you": "一句“我也想玩”，就是一段友谊的开始。",
  "cheng-shi-ren-cuo": "从打翻的牛奶说起，陪孩子一起想办法。",
  "ping-mu-yu-yue-ding": "看完这一集，接下来我们一起做什么？",
  "shu-bu-qi": "没拿到奖杯，也有值得记住的一刻。",
  "xue-xin-ben-ling": "系鞋带、骑小车，每个新本领都从第一次开始。",
  "qin-zi-gou-tong": "慢一点，听听孩子没来得及说完的话。",
  "shou-shi-yu-bian-jie": "给玩具找个家，也给自己留一点空间。",
  "qin-zi-yun-dong-hui": "和爸爸妈妈一起跑、一起运球、一起加油。",
  "shui-qian-gu-shi": "留一盏小灯，一起把今天轻轻合上。",
  "jiao-tong-an-quan": "从家门口的十字路口，出发去认识整座城市。",
  "tian-qi-yu-zi-ran": "抬头看云，低头看草，身边处处藏着为什么。",
  "tang-shi-qi-meng": "跟着诗人的脚步，去看白鹅、明月和春天的雨。",
  "cheng-yu-pin-ge": "走进四个字背后的故事，看看古人怎样想办法。",
  "xi-you-ji-ru-men": "从花果山出发，一路跟着小石猴去冒险。",
  "chuan-tong-jie-ri": "过年、赏月、包粽子，一起找找节日的来历。",
  "gong-cheng-che": "从第一铲土到公园开门，看看工程车们怎样合作。",
};

export const dynamicParams = false;

export function generateStaticParams(): Params[] {
  return getAllTopics().map((topic) => ({ topicId: topic.id }));
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const topic = getTopic((await params).topicId);
  if (!topic) return {};
  const books = getTopicReadingOrder(topic);
  return pageMetadata({
    path: topicPath(topic),
    title: `${topic.searchLabel}推荐：${books.length} 本免费在线阅读 | StoryBloom`,
    description: topic.description,
    image: books[0] && bookCover(books[0].book),
  });
}

export default async function LibraryTopicPage({ params }: { params: Promise<Params> }) {
  const topic = getTopic((await params).topicId);
  if (!topic) notFound();

  const books = getTopicReadingOrder(topic);
  const lead = books[0];
  if (!lead) notFound();
  const first = createLibraryBookSummary(lead.series, lead.book);
  const remaining = books.slice(1).map(({ series, book }) => ({
    ...createLibraryBookSummary(series, book), searchText: "",
  }));
  const guide = books.map(({ book }) => ({
    book,
    note: book.parentGuide?.goal ?? book.idiomMeaning?.zh ?? book.poem?.appreciation.zh ?? book.moral?.zh,
  }));
  const questionItems = books.flatMap(({ book }) => {
    const question = book.parentGuide?.questions[0];
    return question ? [{ book, question }] : [];
  });
  const useBookQuestions = questionItems.length >= 3;
  const fallbackPrompts = !useBookQuestions ? (topic.discussionPrompts ?? []) : [];
  const all = getAllTopics();
  const position = all.findIndex(item => item.id === topic.id);
  const related = [...all.slice(position + 1), ...all.slice(0, position)]
    .map(item => ({ item, overlap: item.bookIds.filter(id => topic.bookIds.includes(id)).length }))
    .sort((a, b) => b.overlap - a.overlap ||
      Number(b.item.group === topic.group) - Number(a.item.group === topic.group))
    .slice(0, 4)
    .map(({ item }) => item);
  const tone = ["shui-qian-gu-shi", "pa-hei-dan-xiao"].includes(topic.id) ? "night"
    : ["gong-cheng-che", "jiao-tong-an-quan", "tian-qi-yu-zi-ran", "xue-xin-ben-ling"].includes(topic.id) ? "sky"
    : ["qing-xu-guan-li", "qin-zi-gou-tong", "chuan-tong-jie-ri", "xi-you-ji-ru-men"].includes(topic.id) ? "apricot"
    : "leaf";

  return (
    <main className={styles.page} data-tone={tone}>
      <JsonLd data={topicStructuredData(topic)} />
      <LibraryScrollRestorer />
      <TopicNav />
      <header className={styles.title}>
        <div><h1>{topic.name}</h1><span>{books.length} 本绘本</span></div>
        <p>{introductions[topic.id] ?? topic.heading}</p>
      </header>

      <section className={styles.feature} aria-label="先读哪一本">
        <svg className={styles.trail} viewBox="0 0 500 260" aria-hidden="true" fill="currentColor">
          <path d="M-30 192C38 142 68 237 27 227C-24 215 64 151 137 230S327 308 350 253Q374 211 436 233" stroke="currentColor" fill="none" strokeDasharray="3 6" strokeLinecap="round" />
          <path d="M438 211l36 10-30 19 2-12 18-6-21 3zM407 66q2 9 9 10-7 1-9 10-2-9-9-10 7-1 9-10M376 93q0 5 5 6-5 1-5 6-1-5-5-6 5-1 5-6"/>
        </svg>
        <LibraryLink href={first.href} className={styles.featureLink} remember preload
          pendingLabel={`正在打开《${first.title}》…`}>
          <span className={styles.jacket}>
            {first.coverImage && <Image priority src={first.coverImage} alt="" fill sizes="(max-width: 680px) 38vw, 252px" />}
          </span>
          <div className={styles.featureCopy}>
            <span className={styles.kicker}><BookmarkSimple weight="fill" aria-hidden="true" />推荐先读</span>
            <h2>{first.title}</h2>
            <p>{first.subtitle}</p>
            <small>{first.metadata.ageRange.min}–{first.metadata.ageRange.max} 岁 · 约 {first.metadata.estimatedMinutes} 分钟</small>
            <span className={styles.read}><BookOpenText weight="duotone" aria-hidden="true" />开始阅读</span>
          </div>
        </LibraryLink>
        <LibraryFavoriteButton contentId={first.contentId} compact />
      </section>

      <section className={styles.group} aria-label={`${topic.name}绘本`}>
        <header className={styles.sectionTitle}>
          <h2>接着读</h2>
          <a href="#guide">共读指南 <CaretDown aria-hidden="true" /></a>
        </header>
        <TopicShelf books={remaining} />
      </section>

      <section className={styles.guide} id="guide" aria-label="共读指南">
        <h2>共读指南</h2>
        <details data-library-section id="reading-order">
          <summary>从哪一本开始读？<CaretDown /></summary>
          <div>
            <h3>{topic.heading}</h3>
            <p>{topic.description}</p>
            <p>{topic.startHere}</p>
            {guide.some(item => item.note) && <ul>
              {guide.map(({ book, note }) => note && (
                <li key={libraryBookPath(book)}><LibraryLink href={libraryBookPath(book)} remember>《{book.title}》</LibraryLink>{note}</li>
              ))}
            </ul>}
          </div>
        </details>
        {useBookQuestions || fallbackPrompts.length > 0 ? (
          <details data-library-section id="questions">
            <summary>读完以后，可以这样问孩子<CaretDown /></summary>
            <div>
              <ul>
                {useBookQuestions
                  ? questionItems.map(({ book, question }) => (
                    <li key={libraryBookPath(book)}><LibraryLink href={libraryBookPath(book)} remember>《{book.title}》</LibraryLink>{question}</li>
                  ))
                  : fallbackPrompts.map(prompt => <li key={prompt}>{prompt}</li>)}
              </ul>
            </div>
          </details>
        ) : null}
        <details data-library-section id="faq">
          <summary>家长常问的 {topic.faqs.length} 个问题<CaretDown /></summary>
          <div>
            {topic.faqs.map(faq => (
              <article key={faq.question}>
                <h3>{faq.question}</h3>
                <p>{faq.answer}</p>
              </article>
            ))}
          </div>
        </details>
      </section>

      <section className={styles.group} aria-label="更多绘本专题">
        <header className={styles.sectionTitle}>
          <h2>更多专题</h2>
          <LibraryLink href="/library/topics">全部专题 <ArrowRight aria-hidden="true" /></LibraryLink>
        </header>
        <TopicGrid topics={related} label="相关专题" />
      </section>
      <section className={styles.create} aria-label="生成专属绘本">
        <div>
          <h2>把你家的故事也画下来</h2>
          <p>「{topic.idea}」</p>
        </div>
        <a href={storyCreationHref({ idea: topic.idea })}>用这句话开始写 <ArrowRight aria-hidden="true" /></a>
      </section>
    </main>
  );
}

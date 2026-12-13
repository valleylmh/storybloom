import Image from "next/image";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import { SquaresFour } from "@phosphor-icons/react/dist/ssr/SquaresFour";
import LibraryLink from "@/components/library/LibraryLink";
import { getTopicReadingOrder, topicPath, type LibraryTopic } from "@/lib/library/topics";
import { bookCover } from "@/lib/library/seo";
import styles from "./Topics.module.css";

export function TopicNav({ index = false }: { index?: boolean }) {
  return (
    <nav className={styles.nav} aria-label="页面导航">
      <LibraryLink href="/library" aria-label="返回绘本馆" className={styles.brand}>
        <ArrowLeft aria-hidden="true" /><span>StoryBloom</span>绘本馆
      </LibraryLink>
      {index ? <LibraryLink href="/en/library/topics" hrefLang="en" lang="en">English</LibraryLink> :
        <LibraryLink href="/library/topics" preload><SquaresFour weight="duotone" aria-hidden="true" />全部专题</LibraryLink>}
    </nav>
  );
}

export function TopicGrid({ topics, label, first = false }: {
  topics: LibraryTopic[]; label: string; first?: boolean;
}) {
  return (
    <div className={styles.collections} role="group" aria-label={label}>
      {topics.map((topic, index) => {
        const books = getTopicReadingOrder(topic);
        const cover = books[0] && bookCover(books[0].book);
        return (
          <LibraryLink key={topic.id} href={topicPath(topic)} className={styles.collection}
            remember preload={first && index === 0} pendingLabel={`正在打开「${topic.name}」…`}>
            {cover && <Image src={cover} alt="" fill priority={first && index < 2}
              sizes="(max-width: 680px) 46vw, (max-width: 950px) 31vw, 280px" />}
            <span className={styles.caption}>
              <span>{topic.name}</span>
              <small>{books.length} 本绘本</small>
            </span>
          </LibraryLink>
        );
      })}
    </div>
  );
}

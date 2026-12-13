import { TopicGrid, TopicNav } from "./TopicGrid";
import styles from "./Topics.module.css";
import LibraryScrollRestorer from "@/components/library/LibraryScrollRestorer";
import JsonLd from "@/components/seo/JsonLd";
import {
  getAllTopics,
  getTopicsByGroup,
  topicPath,
} from "@/lib/library/topics";
import { breadcrumbs, pageMetadata } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

const DESCRIPTION =
  "入园焦虑、怕黑、发脾气、收拾与边界、睡前故事、交通安全、自然科普、唐诗启蒙与成语智慧……按孩子正在经历的事或当下兴趣找绘本。每个专题精选几本中英双语绘本，免费在线阅读，附共读建议与家长问答。";

export const metadata = pageMetadata({
  path: "/library/topics",
  bilingual: true,
  title: "按场景与主题找绘本：入园焦虑、睡前故事、交通安全、科普与唐诗 | StoryBloom",
  description: DESCRIPTION,
});

export default function LibraryTopicsPage() {
  const topics = getAllTopics();
  const parentingTopics = getTopicsByGroup("parenting");
  const themeTopics = getTopicsByGroup("theme");

  return (
    <main className={styles.page}>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              url: toAbsoluteAppUrl("/library/topics"),
              name: "按场景与主题找绘本",
              description: DESCRIPTION,
              inLanguage: "zh-CN",
              mainEntity: {
                "@type": "ItemList",
                numberOfItems: topics.length,
                itemListElement: topics.map((topic, index) => ({
                  "@type": "ListItem",
                  position: index + 1,
                  name: topic.name,
                  url: toAbsoluteAppUrl(topicPath(topic)),
                })),
              },
            },
            breadcrumbs([
              { name: "首页", path: "/" },
              { name: "绘本馆", path: "/library" },
              { name: "绘本专题", path: "/library/topics" },
            ]),
          ],
        }}
      />

      <LibraryScrollRestorer />
      <TopicNav index />
      <header className={styles.intro}>
        <div>
          <h1>绘本专题</h1>
          <p>从孩子今天遇到的小事，找到今晚想读的故事。</p>
        </div>
        <nav className={styles.jump} aria-label="按分类浏览">
          <a href="#parenting">成长场景 <span>{parentingTopics.length}</span></a>
          <a href="#themes">阅读主题 <span>{themeTopics.length}</span></a>
        </nav>
      </header>

      <section id="parenting" className={styles.group} aria-labelledby="topics-parenting-heading">
        <h2 id="topics-parenting-heading">成长场景</h2>
        <TopicGrid topics={parentingTopics} label="育儿情境专题" first />
      </section>
      <section id="themes" className={styles.group} aria-labelledby="topics-theme-heading">
        <h2 id="topics-theme-heading">阅读主题</h2>
        <TopicGrid topics={themeTopics} label="阅读主题专题" />
      </section>
    </main>
  );
}

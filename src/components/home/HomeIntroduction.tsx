import Link from "@/components/layout/NavigationLink";
import {
  FEATURED_ENGLISH_TOPIC_LINKS,
  FEATURED_TOPIC_LINKS,
} from "@/lib/library/topic-links";
import { localizedPath, type SiteLocale } from "@/lib/seo";
import { isFamilyVoiceCloningEnabled } from "@/lib/family-voice";
import styles from "./HomeIntroduction.module.css";

export default function HomeIntroduction({ locale = "zh" }: { locale?: SiteLocale }) {
  const en = locale === "en";
  const topics = en ? FEATURED_ENGLISH_TOPIC_LINKS : FEATURED_TOPIC_LINKS;
  const steps = en
    ? [
        {
          num: "01",
          title: "Start with a moment",
          desc: "Share a bedtime question or everyday story and pick your character.",
        },
        {
          num: "02",
          title: "Watch the book bloom",
          desc: "Bilingual text and custom illustrations arrive page by page.",
        },
        {
          num: "03",
          title: "Read, listen & keep",
          desc: "Enjoy read-aloud narration, flipbook videos, or save to your shelf.",
        },
      ]
    : [
        {
          num: "01",
          title: "写下一句想法",
          desc: "日常小事或睡前奇想，选好主角与画风即可开篇。",
        },
        {
          num: "02",
          title: "生成双语绘本",
          desc: "中英对照正文与专属插画逐页呈现，随时微调版式。",
        },
        {
          num: "03",
          title: "共读与珍藏",
          desc: "配音朗读、生成 3D 翻书视频，或导出长图留作纪念。",
        },
      ];

  return (
    <section
      className={styles.introduction}
      aria-labelledby="home-introduction-title"
      lang={en ? "en" : "zh-CN"}
    >
      <Link className={styles.skill} href={localizedPath("/skill", locale)}>
        <strong>StoryBloom Skill</strong>
        <span>{en ? "Make bilingual picture books locally with your own AI agent" : "用自己的 AI Agent 在本地创作双语绘本"}</span>
        <b>{en ? "Get the skill" : "下载技能"} →</b>
      </Link>
      <header className={styles.header}>
        <p className={styles.eyebrow}>STORIES FOR EVERY LITTLE MOMENT</p>
        <h2 id="home-introduction-title">
          {en
            ? "AI storybooks, made for reading together"
            : "把身边的小事，写成今晚的亲子绘本"}
        </h2>
        <p className={styles.lead}>
          {en
            ? "Turn a small daily spark into an illustrated bilingual storybook—or pick a free bedtime classic straight from our library."
            : "一句想法即可生成中英双语插画绘本；不想创作时，也能直接翻开绘本馆的免费睡前故事。"}
        </p>
      </header>

      <ol className={styles.steps} aria-label={en ? "How it works" : "三步创作流程"}>
        {steps.map((step) => (
          <li key={step.num} className={styles.stepCard}>
            <span className={styles.stepNum} aria-hidden="true">
              {step.num}
            </span>
            <h3>{step.title}</h3>
            <p>{step.desc}</p>
          </li>
        ))}
      </ol>

      <div className={styles.explore}>
        <div className={styles.exploreTop}>
          <div>
            <h3>{en ? "Free bilingual library & topics" : "不用创作，直接翻开双语绘本馆"}</h3>
            <p>
              {en
                ? "Curated bedtime stories, idioms, Tang poems, and everyday themes with reading prompts."
                : "成语、唐诗、自然科普与成长日常，附亲子共读提问。"}
            </p>
          </div>
          <nav className={styles.links} aria-label={en ? "Explore StoryBloom" : "探索 StoryBloom"}>
            <Link href={localizedPath("/library", locale)} className={styles.primaryLink}>
              {en ? "Browse library" : "逛逛绘本馆"}
              <span aria-hidden="true">→</span>
            </Link>
            <Link href={localizedPath("/library/topics", locale)}>
              {en ? "All topics" : "全部专题"}
            </Link>
            {process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" && <Link href={localizedPath("/inspiration", locale)}>
              {en ? "Daily ideas" : "每日灵感"}
            </Link>}
          </nav>
        </div>

        <div className={styles.topics} aria-label={en ? "Featured topics" : "精选绘本专题"}>
          {topics.map((topic) => (
            <Link
              key={topic.id}
              href={localizedPath(`/library/topics/${topic.id}`, locale)}
              className={styles.topicPill}
            >
              {topic.name}
            </Link>
          ))}
        </div>
      </div>

      <section className={styles.faq} aria-labelledby="home-faq-title">
        <div className={styles.faqHeader}>
          <h3 id="home-faq-title">{en ? "Common questions" : "常见问题"}</h3>
          <span>{en ? "Quick answers before you begin" : "开始前你可能想知道"}</span>
        </div>
        <div className={styles.faqList}>
          <details>
            <summary>{en ? "Can I read without an account?" : "需要登录才能使用吗？"}</summary>
            <p>
              {en
                ? "Read public books and create a guest story without signing in. Sign in to sync books across devices."
                : "公开绘本馆和临时创作都无需登录；登录账号后，绘本与成长记录可跨设备同步。"}
            </p>
          </details>
          <details>
            <summary>{en ? "Can my own voice narrate the book?" : "可以用家人的声音朗读吗？"}</summary>
            {isFamilyVoiceCloningEnabled() ? (
              <p>
                {en
                  ? "Yes—record a 10–20s clip right in the workbench or save it to a family character for narration and flipbook videos."
                  : "可以。在工作台「朗读」或「绘本视频」中录制 10–20 秒人声即可试用，登录后可永久保存到家庭角色长期复用。"}
                {" "}
                <Link href="/me/characters">{en ? "Manage family characters" : "管理家庭角色"}</Link>
              </p>
            ) : (
              <p>
                {en
                  ? "Built-in bilingual narration works out of the box with no setup required."
                  : "内置标准中英双语旁白可直接朗读；更多录音与授权说明可查看隐私指引。"}
                {" "}
                <Link href="/child-family-data#voice" hrefLang="zh-CN">
                  {en ? "Voice & privacy guide" : "了解录音与授权"}
                </Link>
              </p>
            )}
          </details>
          <details>
            <summary>{en ? "What ages are the stories for?" : "适合多大的孩子？"}</summary>
            <p>
              {en
                ? "Most library stories fit ages 4–8, and you can tailor age, language, and tone when creating your own book."
                : "绘本馆故事多适合 3–8 岁亲子共读；创作专属绘本时可按孩子年龄与兴趣自由调整。"}
            </p>
          </details>
          <details>
            <summary>{en ? "How can I save or share a book?" : "生成后怎么保存和分享？"}</summary>
            <p>
              {en
                ? "Export as a long image or a 16:9 3D flipbook video, or sync to My Books after signing in."
                : "支持导出分享长图与 16:9 翻书视频，登录后会自动保存到「我的绘本」随时回看。"}
            </p>
          </details>
        </div>
      </section>
    </section>
  );
}

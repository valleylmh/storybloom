import Link from "next/link";
import JsonLd from "@/components/seo/JsonLd";
import { HOME_SHARE_IMAGE, localizedPath, pageMetadata, PROJECT_REPOSITORY, type SiteLocale } from "@/lib/seo";
import { buildFaqJsonLd, getAboutFaq } from "@/lib/seo-geo";
import styles from "@/app/privacy/TrustDocument.module.css";

const COPY = {
  zh: {
    title: "关于 StoryBloom",
    description: "了解 StoryBloom 如何制作双语绘本、使用家庭录音，以及如何联系项目维护者。",
    home: "返回首页",
    lead: "StoryBloom 是由 valleylmh 维护的开源家庭绘本项目。家长可以把孩子的成长小事做成绘本，也可以在绘本馆挑一本中英双语故事，睡前和孩子一起听。",
    creation: "绘本是怎样做出来的？",
    process: "创作时，AI 根据家长提供的想法生成文字和插画。记录真实经历时，家长可以先确认要写进故事的事实。家庭声音克隆涉及单独的录音授权，具体用途和数据处理方式见下方说明。",
    privacy: "了解儿童与家庭数据的处理方式",
    contact: "联系我们",
    feedback: "使用时遇到问题、发现绘本中的错字或想建议一本新书，都可以联系维护者。反馈绘本内容时，附上书名和页码，方便定位。",
    chat: "在线联系客服",
    issues: "在 GitHub 反馈公开问题",
    repository: "查看开源项目",
  },
  en: {
    title: "About StoryBloom",
    description: "How StoryBloom makes bilingual picture books, uses family voice recordings and handles questions from readers.",
    home: "Back to the homepage",
    lead: "StoryBloom is an open-source family storybook project maintained by valleylmh. Parents can turn everyday memories into picture books or choose a Chinese and English story to listen to together at bedtime.",
    creation: "How are the stories made?",
    process: "AI turns a parent’s idea into text and illustrations. For a story about a real event, parents can confirm which details to include. Our family data guide explains the separate recording consent required for voice cloning.",
    privacy: "Read about children’s and family data (Chinese)",
    contact: "Contact us",
    feedback: "Contact the maintainer if you need help, spot an error or want to suggest a book. For feedback about a story, include its title and page number.",
    chat: "Chat with support",
    issues: "Report a public issue on GitHub",
    repository: "View the open-source project",
  },
};

export function aboutMetadata(locale: SiteLocale) {
  const copy = COPY[locale];
  return pageMetadata({ path: "/about", locale, bilingual: true, title: copy.title, description: copy.description, image: HOME_SHARE_IMAGE });
}

export default function AboutStoryBloom({ locale }: { locale: SiteLocale }) {
  const copy = COPY[locale];
  const faqItems = getAboutFaq(locale);
  const property = process.env.NEXT_PUBLIC_TAWK_PROPERTY_ID?.trim();
  const widget = process.env.NEXT_PUBLIC_TAWK_WIDGET_ID?.trim();
  return (
    <main className={styles.page}>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [buildFaqJsonLd(locale)],
        }}
      />
      <nav className={styles.topbar}>
        <Link href={localizedPath("/", locale)} className={styles.brand}>StoryBloom</Link>
        <Link href={localizedPath("/", locale)} className={styles.backLink}>{copy.home}</Link>
      </nav>
      <header className={styles.hero}>
        <h1>{copy.title}</h1>
        <p className={styles.lead}>{copy.lead}</p>
        <a className={styles.inlineLink} href={PROJECT_REPOSITORY}>{copy.repository}</a>
      </header>
      <section className={styles.section}>
        <h2>{copy.creation}</h2>
        <p>{copy.process}</p>
        <Link className={styles.inlineLink} href="/child-family-data" hrefLang="zh-CN">{copy.privacy}</Link>
      </section>
      <section id="contact" className={styles.section}>
        <h2>{copy.contact}</h2>
        <p>{copy.feedback}</p>
        {property && widget && <p><a className={styles.inlineLink} href={`https://tawk.to/chat/${encodeURIComponent(property)}/${encodeURIComponent(widget)}`} rel="noreferrer">{copy.chat}</a></p>}
        <a className={styles.inlineLink} href={`${PROJECT_REPOSITORY}/issues`}>{copy.issues}</a>
      </section>
      <section id="faq" className={styles.section}>
        <h2>{locale === "en" ? "Frequently Asked Questions" : "常见问题"}</h2>
        {faqItems.map((item) => (
          <div key={item.question} style={{ marginTop: 14 }}>
            <h3 style={{ margin: "0 0 6px", fontSize: "1rem" }}>{item.question}</h3>
            <p>{item.answer}</p>
          </div>
        ))}
      </section>
    </main>
  );
}

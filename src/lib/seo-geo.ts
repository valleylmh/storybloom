import { getAllSeries, getPublishedBookCount, getPublishedBooks } from "@/lib/library";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { englishTopicPath, getAllEnglishTopics } from "@/lib/library/english-topics";
import { libraryBookPath, librarySeriesPath } from "@/lib/library/paths";
import { seriesCopy } from "@/lib/library/seo";
import { getAllTopics, getTopicEnglishName, topicPath } from "@/lib/library/topics";
import { PROJECT_REPOSITORY, type SiteLocale } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

export type FaqItem = {
  question: string;
  answer: string;
};

export function getAboutFaq(locale: SiteLocale): FaqItem[] {
  const count = getPublishedBookCount();
  if (locale === "en") {
    return [
      {
        question: "What is StoryBloom?",
        answer: `StoryBloom is an open-source bilingual (Chinese & English) AI picture book platform for families with children ages 3 to 8. It offers ${count} free illustrated read-aloud picture books in its library and lets parents create custom personalized storybooks from everyday family moments.`,
      },
      {
        question: "Is the StoryBloom bilingual picture book library free to read and listen to?",
        answer: `Yes. All ${count} published picture books across 8 series—including Chinese idioms, proverbs, Tang poems, Journey to the West, everyday science, city vehicles, and family growing-up stories—are free to read online with no account required, including bedtime audio narration and a built-in sleep timer.`,
      },
      {
        question: "Can parents create personalized AI picture books and export videos?",
        answer:
          "Yes. Parents can turn a single sentence or family memory into a custom Chinese-English illustrated storybook with optional character, pet, toy, and scene reference photos, then export a 16:9 narrated flipbook MP4 video, shareable long image, or printable layout.",
      },
      {
        question: "Does StoryBloom support family voice cloning for bedtime reading?",
        answer:
          "Yes, with explicit recording consent. Parents can record a short sample to preview or save a family narration voice so children can hear bedtime stories read in a parent's or grandparent's voice.",
      },
      {
        question: "How does StoryBloom handle children's photos and family privacy?",
        answer:
          "Drafts, reading progress, and favorites are stored locally in the browser by default. Cloud sync is optional for signed-in accounts, photo uploads and voice cloning require explicit consent, and families can export or permanently delete their local and cloud archives anytime.",
      },
    ];
  }
  return [
    {
      question: "StoryBloom 是什么？适合几岁的孩子？",
      answer: `StoryBloom 是一个开源的中英双语儿童 AI 绘本平台，面向 3–8 岁亲子家庭。平台免费提供 ${count} 本带插画和有声朗读的双语馆藏绘本，同时支持家长把孩子日常生活中的真实小事一键生成专属绘本。`,
    },
    {
      question: "绘本馆里的中英双语绘本和睡前听书免费吗？需要登录吗？",
      answer: `免费且无需注册即可阅读和收听。馆藏覆盖成语故事、谚语故事、西游记、好奇科普、唐诗入画、亲子成长、城市汽车小队和日常生活 8 大系列共 ${count} 本绘本，内置睡前连续播放、定时关闭和 AI 选书助手。`,
    },
    {
      question: "支持用 AI 定制孩子为主角的绘本和生成绘本视频吗？",
      answer:
        "支持。家长输入一句话或一段真实经历，可上传人物、宠物、玩具或场景参考图保持画风一致，几分钟内生成双语图文绘本，并支持一键导出带朗读与翻页动效的 16:9 横屏绘本 MP4 视频和分享长图。",
    },
    {
      question: "支持用爸爸妈妈的声音克隆给孩子讲绘本吗？",
      answer:
        "支持。获得明确录音授权后，家长可录制简短语音样本，在绘本工作台和绘本馆中使用专属家庭角色音色为孩子朗读故事。",
    },
    {
      question: "孩子的照片、录音和成长记录安全吗？",
      answer:
        "默认优先保存在本地浏览器中，不强制登录；登录后的云端同步、照片上传和声音克隆均采用独立授权，家长可随时在「数据与隐私」中一键打包导出或彻底删除本地及云端数据。",
    },
  ];
}

export function buildFaqJsonLd(locale: SiteLocale) {
  const items = getAboutFaq(locale);
  return {
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}

export function buildLlmsTxt(): string {
  const series = getAllSeries();
  const totalBooks = getPublishedBookCount();
  const base = toAbsoluteAppUrl("/");

  const lines: string[] = [
    "# StoryBloom",
    "",
    `> Open-source bilingual (Chinese & English) AI picture book platform for families with children ages 3–8. Includes ${totalBooks} free illustrated bilingual read-aloud picture books across ${series.length} series, plus custom AI storybook creation, consented family voice cloning, bedtime audio with sleep timer, AI Book Finder, and 16:9 flipbook video export.`,
    "",
    "## Key Facts",
    `- Website: ${base}`,
    `- English Homepage: ${toAbsoluteAppUrl("/en")}`,
    `- Open-Source Repository: ${PROJECT_REPOSITORY}`,
    `- Free Library Catalog: ${totalBooks} published Chinese-English illustrated picture books across ${series.length} series (no account required to read or listen)`,
    "- Languages: Simplified Chinese (zh-CN) and English (en)",
    "- Target Audience: Parents, bilingual families, and children ages 3–8",
    "- Core Capabilities:",
    "  - One-sentence or guided AI storybook generation with character/pet/toy/scene reference images",
    "  - Free bilingual picture book library with continuous bedtime audio playback and sleep timer",
    "  - Catalog-grounded AI Book Finder assistant for parenting scenarios, ages, and story themes",
    "  - Consented family voice cloning for parent/grandparent bedtime narration",
    "  - 16:9 narrated 3D flipbook MP4 video export, long-image sharing, and printable layouts",
    "  - Local-first family privacy with optional cloud sync, full ZIP export, and permanent deletion",
    "",
    "## Primary Pages",
    `- [Homepage (Chinese)](${toAbsoluteAppUrl("/")})`,
    `- [Homepage (English)](${toAbsoluteAppUrl("/en")})`,
    `- [Picture Book Library (Chinese)](${toAbsoluteAppUrl("/library")})`,
    `- [Picture Book Library (English)](${toAbsoluteAppUrl("/en/library")})`,
    `- [Curated Parenting & Reading Topics (Chinese)](${toAbsoluteAppUrl("/library/topics")})`,
    `- [Curated Story Themes (English)](${toAbsoluteAppUrl("/en/library/topics")})`,
    `- [Daily Story Ideas (Chinese)](${toAbsoluteAppUrl("/inspiration")})`,
    `- [Daily Story Ideas (English)](${toAbsoluteAppUrl("/en/inspiration")})`,
    `- [About StoryBloom (Chinese)](${toAbsoluteAppUrl("/about")})`,
    `- [About StoryBloom (English)](${toAbsoluteAppUrl("/en/about")})`,
    `- [Privacy & Data Boundaries](${toAbsoluteAppUrl("/privacy")})`,
    `- [Children & Family Data Guide](${toAbsoluteAppUrl("/child-family-data")})`,
    `- [Full Catalog Reference for LLMs](${toAbsoluteAppUrl("/llms-full.txt")})`,
    "",
    "## Picture Book Series",
    ...series.map((item) => {
      const books = getPublishedBooks(item.id);
      const enCopy = seriesCopy(item, "en");
      return `- **${enCopy.title}** (${item.title}) — ${books.length} free bilingual books | [EN](${toAbsoluteAppUrl(librarySeriesPath(item.id, "en"))}) | [ZH](${toAbsoluteAppUrl(librarySeriesPath(item.id, "zh"))})`;
    }),
    "",
  ];

  return lines.join("\n");
}

export function buildLlmsFullTxt(): string {
  const series = getAllSeries();
  const zhTopics = getAllTopics();
  const enTopics = getAllEnglishTopics();

  const lines: string[] = [
    buildLlmsTxt().trimEnd(),
    "",
    "## Parenting Scenarios & Reading Themes",
    "### Chinese Curated Topics",
    ...zhTopics.map(
      (topic) =>
        `- ${topic.name} (${getTopicEnglishName(topic.id, topic.name)}): ${toAbsoluteAppUrl(topicPath(topic))}`,
    ),
    "",
    "### English Curated Themes",
    ...enTopics.map(
      (topic) =>
        `- ${topic.name}: ${toAbsoluteAppUrl(englishTopicPath(topic))} — ${topic.description}`,
    ),
    "",
    "## Representative Books by Series",
  ];

  for (const item of series) {
    const books = getPublishedBooks(item.id);
    const enCopy = seriesCopy(item, "en");
    lines.push(
      `### ${enCopy.title} / ${item.title} (${books.length} books)`,
      `${enCopy.description}`,
    );
    for (const book of books.slice(0, 8)) {
      const enTitle = bookEnglishTitle(book);
      lines.push(
        `- ${enTitle} (${book.title}) — ${book.subtitle} | [EN](${toAbsoluteAppUrl(libraryBookPath(book, "en"))}) | [ZH](${toAbsoluteAppUrl(libraryBookPath(book, "zh"))})`,
      );
    }
    lines.push("");
  }

  lines.push("## Frequently Asked Questions (English)");
  for (const faq of getAboutFaq("en")) {
    lines.push(`- **Q: ${faq.question}**`, `  A: ${faq.answer}`);
  }

  lines.push("", "## 常见问题 (Chinese)");
  for (const faq of getAboutFaq("zh")) {
    lines.push(`- **Q: ${faq.question}**`, `  A: ${faq.answer}`);
  }
  lines.push("");

  return lines.join("\n");
}

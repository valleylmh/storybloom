import Link from "next/link";
import Image from "next/image";
import { pageMetadata, type SiteLocale } from "@/lib/seo";
import InstallActions, { CopyPromptButton } from "./InstallActions";
import styles from "./Skill.module.css";

export function skillMetadata(locale: SiteLocale) {
  const en = locale === "en";
  return pageMetadata({
    path: "/skill",
    locale,
    bilingual: true,
    title: en
      ? "StoryBloom Skill | Create bilingual picture books with your AI agent"
      : "StoryBloom 绘本 Skill｜用自己的 AI Agent 在本地制作双语绘本",
    description: en
      ? "Download the local picture book skill for Codex, Claude Code and WorkBuddy. Create bilingual stories, import artwork and export printable PDFs, offline flipbooks and narrated MP4 videos."
      : "下载适用于 Codex、Claude Code 和 WorkBuddy 的绘本创作技能。用自己的模型写中英双语故事，自动配图或导入插画，本地导出 PDF、离线翻页绘本和有声翻页视频 MP4。",
  });
}

function ChevronLeft() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRight() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function SkillPage({ locale }: { locale: SiteLocale }) {
  const en = locale === "en";
  const home = en ? "/en" : "/";
  const steps = en
    ? [
        [
          "Install the skill",
          "Paste the install prompt into your agent or follow the steps below. In WorkBuddy, upload the ZIP directly.",
        ],
        [
          "Share a story idea",
          "Review the outline, bilingual pages and a character sample. Say “generate the whole book now” to skip review.",
        ],
        [
          "Keep the whole book",
          "Open reader.html for bilingual read-aloud and automatic page turns, print book.pdf, or export a 3D flipbook book.mp4 video. Keep the editable folder to revise any page later.",
        ],
      ]
    : [
        [
          "装进你的 Agent",
          "粘贴安装指令，或按下方说明手动安装。WorkBuddy 可直接上传 ZIP，无需解压。",
        ],
        [
          "说出一个故事点子",
          "先看大纲、双语文案和角色样图，满意后再配图。也可以说「直接生成整本」跳过预览。",
        ],
        [
          "把绘本带回家",
          "打开 reader.html 听中英文朗读、自动翻页，打印 book.pdf，或直接导出 3D 翻页有声视频 book.mp4。保留作品文件夹，以后还能单独重画某一页。",
        ],
      ];

  const promptText = en
    ? "Use StoryBloom to write eight bilingual pages about a bunny’s first train ride for a five-year-old. Show me the watercolor character first."
    : "用 StoryBloom 给五岁的孩子做一本《小兔子第一次坐高铁》，八页，中英双语，水彩风。先给我看小兔子的样子。";

  const tags = en
    ? ["Bilingual CN/EN", "Printable PDF", "Offline Read-Aloud", "Flipbook MP4"]
    : ["中英双语", "可打印 PDF", "离线朗读翻页", "3D 翻页视频 MP4"];

  const installPaths = [
    ["Codex", "~/.agents/skills/storybloom/"],
    ["Claude Code", "~/.claude/skills/storybloom/"],
    ["WorkBuddy", en ? "Skills → Add skill → Upload skill → Select ZIP" : "技能 → 添加技能 → 上传技能 → 选择 ZIP 文件"],
  ];

  return (
    <div className={styles.shell} lang={en ? "en" : "zh-CN"}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link href={home} className={styles.backBtn}>
            <ChevronLeft />
            <span>StoryBloom</span>
          </Link>
          <span className={styles.topbarTitle}>{en ? "Skill" : "绘本 Skill"}</span>
          <Link href={en ? "/skill" : "/en/skill"} className={styles.localeBtn}>
            {en ? "中文" : "English"}
          </Link>
        </div>
      </header>

      <main className={styles.page}>
        <section className={styles.hero}>
          <div className={styles.heroMain}>
            <div className={styles.heroHead}>
              <div className={styles.mobileCover} aria-hidden="true">
                <Image
                  src="/gift-books/summer-pocket/cover.webp"
                  alt=""
                  width={120}
                  height={162}
                  priority
                />
              </div>
              <div className={styles.heroTitleGroup}>
                <small className={styles.eyebrow}>STORYBLOOM SKILL · V1.4.0</small>
                <h1>
                  {en ? (
                    <>
                      Make a picture book
                      <br />
                      with your AI agent
                    </>
                  ) : (
                    <>
                      用自己的 AI Agent
                      <br />
                      做一本双语绘本
                    </>
                  )}
                </h1>
              </div>
            </div>

            <div className={styles.tags} aria-label={en ? "Key capabilities" : "核心能力"}>
              {tags.map((tag) => (
                <span key={tag} className={styles.tag}>
                  {tag}
                </span>
              ))}
            </div>

            <p className={styles.lead}>
              {en
                ? "Bring your own models or artwork. Create a printable PDF, an offline flipbook and a narrated 3D flipbook MP4 video, without a StoryBloom account."
                : "用你已有的模型或手绘插画，把一句灵感变成可打印 PDF、离线翻页绘本和有声 3D 翻页视频 MP4。无需 StoryBloom 账号。"}
            </p>

            <InstallActions en={en} />

            <p className={styles.note}>
              {en
                ? "Model costs and data handling depend on your provider."
                : "模型费用和数据处理方式取决于你使用的服务。"}
            </p>
          </div>

          <figure className={styles.heroVisual}>
            <Image
              src="/gift-books/summer-pocket/cover.webp"
              alt={en ? "StoryBloom graduation picture book cover" : "把夏天装进口袋绘本封面"}
              width={330}
              height={445}
              priority
            />
            <figcaption>{en ? "From the StoryBloom collection" : "选自 StoryBloom 精品绘本"}</figcaption>
          </figure>
        </section>

        <section className={styles.guide}>
          <h2 className={styles.sectionTitle}>{en ? "Your first book" : "三步做出第一本书"}</h2>
          <ol className={styles.stepList}>
            {steps.map(([title, detail], i) => (
              <li key={title} className={styles.stepItem}>
                <span className={styles.stepBadge} aria-hidden="true">
                  0{i + 1}
                </span>
                <div className={styles.stepBody}>
                  <h3>{title}</h3>
                  <p>{detail}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className={styles.promptCard}>
            <div className={styles.promptBar}>
              <small className={styles.promptLabel}>{en ? "TRY SAYING" : "试试这样对 Agent 说"}</small>
              <CopyPromptButton text={promptText} en={en} />
            </div>
            <blockquote className={styles.promptQuote}>
              {en ? `“${promptText}”` : `「${promptText}」`}
            </blockquote>
          </div>

          <h2 className={styles.sectionTitle}>{en ? "Setup & export" : "安装与导出"}</h2>
          <div className={styles.accordion}>
            <details open className={styles.faqItem}>
              <summary>{en ? "Manual installation" : "手动安装方式"}</summary>
              <div className={styles.faqBody}>
                <div className={styles.pathList}>
                  {installPaths.map(([agent, path]) => (
                    <div key={agent} className={styles.pathRow}>
                      <span className={styles.pathAgent}>{agent}</span>
                      <code>{path}</code>
                    </div>
                  ))}
                </div>
                <p>
                  {en
                    ? "For Codex and Claude Code, extract the folder containing SKILL.md. Save books separately."
                    : "Codex 和 Claude Code 请解压并确认目录中包含 SKILL.md。作品请另存到技能目录外。"}
                </p>
              </div>
            </details>

            <details className={styles.faqItem}>
              <summary>{en ? "Can I listen offline?" : "能离线听绘本吗？"}</summary>
              <div className={styles.faqBody}>
                <p>
                  {en
                    ? "Your agent uses its own narration tools first. Only unsupported languages fall back to system voices. Embedded recordings work offline. Browser speech depends on the device."
                    : "Agent 优先用自己的语音工具生成中英文配音，缺少哪种语言才用系统语音补上。已嵌入的录音可以断网收听，浏览器语音取决于设备。"}
                </p>
              </div>
            </details>

            <details className={styles.faqItem}>
              <summary>{en ? "No image tool?" : "没有生图工具怎么办？"}</summary>
              <div className={styles.faqBody}>
                <p>
                  {en
                    ? "Use the page prompts to prepare illustrations. Save them under images/ with the requested names, then ask the agent to continue."
                    : "按逐页提示词准备插画，照指定文件名放入 images/，再告诉 Agent「继续成书」。"}
                </p>
              </div>
            </details>

            <details className={styles.faqItem}>
              <summary>{en ? "What do I need to export PDF, reader & video?" : "导出 PDF、翻页书和视频需要安装什么？"}</summary>
              <div className={styles.faqBody}>
                <p>
                  {en
                    ? "Use Node.js 18+ and Chrome or Edge for automatic PDF and offline flipbook export, plus ffmpeg for CLI MP4 flipbook videos (video.mjs). Without Node or ffmpeg, open templates/export.html in your browser to export PDF, reader and video directly."
                    : "自动导出 PDF 与离线翻页书需要 Node.js 18+ 和 Chrome 或 Edge；命令行导出有声翻页视频 MP4（video.mjs）还需安装 ffmpeg。没有 Node 或 ffmpeg 时，也可直接用浏览器打开 templates/export.html 导出 PDF、翻页书和视频。"}
                </p>
              </div>
            </details>
          </div>

          <Link href={`${home}#story-creation`} className={styles.onlineCard}>
            <div>
              <strong>{en ? "Prefer to create online?" : "没有自己的 Agent？"}</strong>
              <span>{en ? "Open StoryBloom web studio directly" : "直接在 StoryBloom 网页版在线创作"}</span>
            </div>
            <ChevronRight />
          </Link>
        </section>
      </main>
    </div>
  );
}

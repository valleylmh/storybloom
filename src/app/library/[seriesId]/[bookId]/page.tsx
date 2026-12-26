import EnglishTopicLinks from "@/components/library/EnglishTopicLinks";
import { getEnglishBookTopics } from "@/lib/library/english-topics";
import JsonLd from "@/components/seo/JsonLd";
import { bookMetadata as createBookMetadata, bookStructuredData } from "@/lib/library/seo";
import {
  getBookEnglishSubtitle,
  getSeriesEnglishTitle,
  getSubseriesEnglishTitle,
} from "@/lib/library/catalog";
import { getLibraryContentId } from "@/lib/library/content-id";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { bookReadingCopy } from "@/lib/library/reading-copy";
import { libraryBookPath } from "@/lib/library/paths";
import { getLibraryAnnouncements, getLibraryBookAudio } from "@/lib/library-book-audio";
import { getLibraryFeedbackConfig } from "@/lib/email/library-feedback";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import {
  LocaleSwitchLink,
  LocalizedText,
} from "@/components/i18n/LocalizedText";
import LibraryBookExperience from "@/components/library/LibraryBookExperience";
import LibraryFavoriteButton from "@/components/library/LibraryFavoriteButton";
import LibraryBookTools from "@/components/library/LibraryBookTools";
import LibraryDetailBackLink from "@/components/library/LibraryDetailBackLink";
import LibraryMobileDisclosure from "@/components/library/LibraryMobileDisclosure";
import LibraryBookStickyTitle from "@/components/library/LibraryBookStickyTitle";
import LibraryTopicLinks from "@/components/library/LibraryTopicLinks";
import LibrarySubscribeCard from "@/components/library/LibrarySubscribeCard";
import {
  getAdjacentBooks,
  getAllSeries,
  getBook,
  getSeries,
  getSeriesBooks,
} from "@/lib/library";
import {
  formatLibraryLanguages,
  getLibraryBookCategoryLabel,
  resolveLibraryBookMetadata,
} from "@/lib/library/metadata";
import { getBookTopics } from "@/lib/library/topics";
import { toAbsoluteAppUrl } from "@/lib/site-url";
import { storyCreationHref } from "@/lib/story-creation-url";

type Params = { seriesId: string; bookId: string };

export function generateStaticParams(): Params[] {
  return getAllSeries().flatMap((series) =>
    getSeriesBooks(series.id).map((book) => ({
      seriesId: series.id,
      bookId: book.id,
    })),
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> {
  const { seriesId, bookId } = await params;
  const book = getBook(seriesId, bookId);
  const series = getSeries(book?.seriesId ?? seriesId);

  if (!series || !book) {
    return {};
  }

  return createBookMetadata(book, series);
}

export default async function LibraryBookPage({
  params,
}: {
  params: Promise<Params>;
}) {
  const { seriesId, bookId } = await params;
  const book = getBook(seriesId, bookId);
  const series = getSeries(book?.seriesId ?? seriesId);

  if (!series || !book) {
    notFound();
  }

  if (book.seriesId !== seriesId) {
    permanentRedirect(`/library/${book.seriesId}/${book.id}`);
  }

  const { previous, next } = getAdjacentBooks(seriesId, bookId);
  // 连载预告：没有已发布的下一本时，展示紧随其后的未发布书（「即将更新」）
  const seriesBooks = getSeriesBooks(seriesId);
  const bookIndex = seriesBooks.findIndex((item) => item.id === bookId);
  const upcomingNext =
    !next && bookIndex !== -1
      ? (seriesBooks
          .slice(bookIndex + 1)
          .find((item) => item.comingSoon) ?? null)
      : null;
  const previewReadyForReview =
    book.pages.length > 0 &&
    book.pages.every(
      (page) => Boolean(page.imageUrl) && page.imageStatus === "complete",
    );
  const bookMetadata = resolveLibraryBookMetadata(book);
  const readingCopy = bookReadingCopy(book);
  const enReadingCopy = bookReadingCopy(book, "en");
  const enTitle = bookEnglishTitle(book);
  const enSubtitle = getBookEnglishSubtitle(book);
  const enSeriesTitle = getSeriesEnglishTitle(series.id, series.title);
  const enSubseriesTitle = getSubseriesEnglishTitle(book.subseries);
  const enAgeLabel = book.ageLabel.replace(/岁/g, " yrs");
  const personalizeHref = storyCreationHref({ personalize: `${series.id}/${book.id}` });
  const currentBookAudio = getLibraryBookAudio(series.id, book.id, book.pages);

  const hasIntroCards = Boolean(
    readingCopy || book.idiomMeaning || book.origin || book.classic,
  );
  const introDisclosureTitle = book.idiomMeaning
    ? bookMetadata.tags.includes("谚语故事")
      ? "谚语释义与出处"
      : "成语释义与出处"
    : book.classic
      ? "经典原文与解读"
      : "绘本导读";

  return (
    <main className="library-page library-detail-page">
      <JsonLd data={bookStructuredData(book, series)} />

      <nav className="library-topbar" aria-label="页面导航">
        <LibraryDetailBackLink
          fallbackHref={`/library/${series.id}`}
          fallbackLabel={series.title}
        />
        <span className="library-topbar-mobile-title">
          <LocalizedText zh={book.title} en={enTitle} />
        </span>
        <div className="library-topbar-right">
          {!book.comingSoon ? (
            <LocaleSwitchLink
              href={libraryBookPath(book, "en")}
              hrefLang="en"
              targetLocale="en"
              className="library-back library-topbar-desktop-only"
            >
              English →
            </LocaleSwitchLink>
          ) : null}
          <span className="library-topbar-mobile-fav">
            <LibraryFavoriteButton
              contentId={getLibraryContentId(book)}
              compact
              toolbar
            />
          </span>
        </div>
      </nav>

      <LibraryBookStickyTitle
        key={`sticky-title-${series.id}/${book.id}`}
        title={book.title}
        englishTitle={enTitle}
        titleId="library-book-title"
        fallbackHref={`/library/${series.id}`}
        fallbackLabel={series.title}
      />

      {book.comingSoon ? (
        <div className="library-preview-banner" role="status">
          {previewReadyForReview
            ? "抢先预览 · 本书文字与插图已完成，等待上线验收"
            : "抢先预览 · 本书文字与插图仍在制作打磨中"}
        </div>
      ) : null}

      <header className="library-hero library-book-hero">
        <p className="library-kicker" style={{ color: series.accent }}>
          <LocalizedText
            zh={`${series.title}${book.subseries ? ` · ${book.subseries.title}` : ""}${book.episodeNumber ? ` · 第 ${book.episodeNumber} 回` : ""} · ${book.ageLabel}`}
            en={`${enSeriesTitle}${enSubseriesTitle ? ` · ${enSubseriesTitle}` : ""}${book.episodeNumber ? ` · Ep. ${book.episodeNumber}` : ""} · ${enAgeLabel}`}
          />
        </p>
        <div className="library-book-title-row">
          <h1 id="library-book-title">
            <LocalizedText zh={book.title} en={enTitle} />
          </h1>
          <LibraryFavoriteButton
            contentId={getLibraryContentId(book)}
            compact
          />
        </div>
        <p className="library-lead">
          <LocalizedText zh={book.subtitle} en={enSubtitle} />
        </p>
        <div className="library-book-detail-actions">
          <div className="library-book-facts" aria-label="绘本信息">
            <span>
              <LocalizedText
                zh={getLibraryBookCategoryLabel(bookMetadata, "zh")}
                en={getLibraryBookCategoryLabel(bookMetadata, "en")}
              />
            </span>
            {book.poem ? (
              <span>
                {book.poem.dynasty} · {book.poem.author}
              </span>
            ) : null}
            <span>
              <LocalizedText
                zh={`约 ${bookMetadata.estimatedMinutes} 分钟`}
                en={`~${bookMetadata.estimatedMinutes} min`}
              />
            </span>
            <span>
              <LocalizedText
                zh={`${bookMetadata.ageRange.min}-${bookMetadata.ageRange.max} 岁`}
                en={`${bookMetadata.ageRange.min}-${bookMetadata.ageRange.max} yrs`}
              />
            </span>
            <span>
              <LocalizedText
                zh={formatLibraryLanguages(bookMetadata.languages, "zh")}
                en={formatLibraryLanguages(bookMetadata.languages, "en")}
              />
            </span>
          </div>
        </div>
      </header>

      {hasIntroCards ? (
        <LibraryMobileDisclosure
          title={introDisclosureTitle}
          englishTitle={book.idiomMeaning ? "Meaning and background" : "About this story"}
          englishSummary={enTitle}
          englishContent={<section className="library-meaning-card">
            <p>{enReadingCopy?.introduction || book.idiomMeaning?.en || book.classic?.childExplanation.en || enSubtitle}</p>
            <Link href={libraryBookPath(book, "en")}>Read the English edition →</Link>
          </section>}
          summary={book.origin ? `来源：${book.origin}` : "展开查看导读与释义"}
          className="library-disclosure-intro"
        >
          {readingCopy ? (
            <section className="library-meaning-card" aria-label="绘本导读">
              <p className="library-meaning-zh">{readingCopy.introduction}</p>
            </section>
          ) : null}

          {book.idiomMeaning || book.origin ? (
            <section
              className="library-meaning-card"
              aria-label={
                book.idiomMeaning
                  ? bookMetadata.tags.includes("谚语故事")
                    ? "谚语释义"
                    : "成语释义"
                  : book.classic
                    ? "经典出处"
                    : "作品出处"
              }
            >
              {book.idiomMeaning ? (
                <>
                  <p className="library-meaning-zh">
                    <strong>{book.title}</strong>：{book.idiomMeaning.zh}
                  </p>
                  <p className="library-meaning-en">{book.idiomMeaning.en}</p>
                </>
              ) : null}
              {book.origin ? (
                <p className="library-meaning-origin">来源：{book.origin}</p>
              ) : null}
            </section>
          ) : null}

          {book.classic ? (
            <section className="library-classic-card" aria-label="经典原文与现代解释">
              <p className="library-classic-label">选自 {book.classic.workTitle}</p>
              <blockquote>
                {book.classic.originalLines.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </blockquote>
              <p className="library-classic-explanation-zh">
                {book.classic.childExplanation.zh}
              </p>
              <p className="library-classic-explanation-en">
                {book.classic.childExplanation.en}
              </p>
              <p className="library-classic-context">
                <strong>放到今天：</strong>{book.classic.historicalContext}
              </p>
            </section>
          ) : null}
        </LibraryMobileDisclosure>
      ) : null}

      <LibraryBookExperience
        key={`${series.id}/${book.id}`}
        englishSeriesTitle={enSeriesTitle}
        englishDedication={book.moral?.en || enSubtitle}
        seriesTitle={series.title}
        byline={`StoryBloom · ${series.title}`}
        dedication={book.moral?.zh?.trim() || book.subtitle?.trim() || undefined}
        playlist={seriesBooks.filter((item) => !item.comingSoon).map((item) => {
          const itemAudio = getLibraryBookAudio(series.id, item.id, item.pages);
          return {
            id: getLibraryContentId(item),
            title: item.title,
            englishTitle: bookEnglishTitle(item),
            announcements: getLibraryAnnouncements(series.id, item.id, {
              title: item.title, englishTitle: bookEnglishTitle(item),
            }),
            cover: item.pages[0]?.imageStatus === "complete" ? item.pages[0].imageUrl : undefined,
            href: `/library/${series.id}/${item.id}`,
            chineseAudio: itemAudio.chineseAudio,
            englishAudio: itemAudio.englishAudio,
            bilingualAudio: itemAudio.bilingualAudio,
          };
        })}
        chineseAudio={currentBookAudio.chineseAudio}
        englishAudio={currentBookAudio.englishAudio}
        bilingualAudio={currentBookAudio.bilingualAudio}
        title={book.title}
        englishTitle={enTitle}
        pages={book.pages}
        accent={series.accent}
        storyKey={`library-${getLibraryContentId(book).replace("/", "-")}`}
        contentType="library"
        contentId={getLibraryContentId(book)}
        floatingActions={{
          feedbackEnabled: Boolean(getLibraryFeedbackConfig()),
          supportQrCodeUrl: process.env.STORYBLOOM_SUPPORT_QR_URL?.trim(),
          supportLabel: process.env.STORYBLOOM_SUPPORT_LABEL?.trim(),
        }}
        personalizeHref={
          bookMetadata.personalizationEnabled ? personalizeHref : undefined
        }
      />

      {/* 无 JS / 搜索引擎兜底：完整正文仍以平铺形式输出 */}
      <noscript>
        <section className="pages-grid library-pages" aria-label="绘本正文">
          {book.pages.map((page) => (
            <article
              key={page.page}
              className="page-card"
              aria-label={`第 ${page.page} 页`}
            >
              <div className="page-image-frame">
                {page.imageUrl && page.imageStatus === "complete" ? (
                  <img
                    src={page.imageUrl}
                    alt={`${book.title} 第 ${page.page} 页插图`}
                    className="page-image"
                    loading={page.page > 2 ? "lazy" : undefined}
                  />
                ) : (
                  <div
                    className="library-page-fallback"
                    style={{ backgroundColor: `${series.accent}18`, color: series.accent }}
                    aria-hidden="true"
                  >
                    <span>{page.page}</span>
                  </div>
                )}
              </div>
              <div className="page-copy">
                <p className="page-zh">{page.zhText}</p>
                <p className="page-en">{page.enText}</p>
              </div>
            </article>
          ))}
        </section>
      </noscript>

      {book.poem?.appreciation || book.moral ? (
        <LibraryMobileDisclosure
          englishTitle={book.poem ? "About the poem" : "Story takeaway"}
          englishSummary="A thought to share after reading"
          englishContent={<section className="library-moral"><p>{book.poem?.appreciation.en ?? book.moral?.en}</p></section>}
          title={book.poem ? "诗意赏析" : "故事寓意"}
          summary={book.poem ? "展开看这首诗的画面与韵味" : "展开看读完可以聊一聊的小启发"}
          className="library-disclosure-moral"
        >
          <section
            className="library-moral"
            aria-label={book.poem ? "诗意" : "寓意"}
          >
            <p className="library-moral-zh">
              {book.poem?.appreciation.zh ?? book.moral?.zh}
            </p>
            <p className="library-moral-en">
              {book.poem?.appreciation.en ?? book.moral?.en}
            </p>
          </section>
        </LibraryMobileDisclosure>
      ) : null}

      {book.parentGuide ? (
        <LibraryMobileDisclosure
          title="给大人的共读锦囊"
          englishTitle="Reading together"
          englishSummary="Questions and activities for families"
          englishContent={<section className="library-parent-guide">
            <h2>Explore {enTitle} together</h2>
            <p>Choose a picture. What do you notice first? What do you think will happen next?</p>
            <p>Take turns retelling the story using just the pictures. Which page would you change, and why?</p>
            <details><summary>Original reading guide in Chinese</summary>
              <p lang="zh-CN">{book.parentGuide.goal}</p>
              {book.parentGuide.questions.map(q => <p lang="zh-CN" key={q}>{q}</p>)}
              <p lang="zh-CN">{book.parentGuide.activity}</p>
            </details>
          </section>}
          summary="共读提问、互动小游戏与分龄建议"
          className="library-disclosure-guide"
        >
          <section className="library-parent-guide" aria-labelledby="library-parent-guide-title">
            <header>
              <p>给大人的共读锦囊</p>
              <h2 id="library-parent-guide-title">
                {book.seriesId === "sanzijing" && !book.classic
                  ? "读完故事，一起试一件小事"
                  : "这次不考背诵，练一种生活能力"}
              </h2>
            </header>
            <div className="library-parent-guide-grid">
              <article>
                <h3>这本想陪孩子练什么</h3>
                <p>{book.parentGuide.goal}</p>
              </article>
              <article>
                <h3>共读时别急着说</h3>
                <p>{book.parentGuide.reminder}</p>
              </article>
              <article>
                <h3>可以这样问</h3>
                <ul>
                  {book.parentGuide.questions.map((question) => (
                    <li key={question}>{question}</li>
                  ))}
                </ul>
              </article>
              <article>
                <h3>今天试试看</h3>
                <p>{book.parentGuide.activity}</p>
              </article>
            </div>
            <div className="library-parent-guide-age-tips" aria-label="分龄提示">
              <p><strong>4–5 岁：</strong>{book.parentGuide.ageTips.age4to5}</p>
              <p><strong>6–8 岁：</strong>{book.parentGuide.ageTips.age6to8}</p>
            </div>
          </section>
        </LibraryMobileDisclosure>
      ) : null}

      <LibraryMobileDisclosure
        title="相关绘本专题"
        englishTitle="Related collections"
        englishSummary="Find more books by topic"
        englishContent={<EnglishTopicLinks topics={getEnglishBookTopics(book)} label="Related topics" showAll />}
        summary="按主题发现更多同类绘本"
        className="library-disclosure-topics"
      >
        <LibraryTopicLinks topics={getBookTopics(book)} label="相关绘本专题" showAll />
      </LibraryMobileDisclosure>

      <nav className="library-adjacent" aria-label="继续阅读">
        {previous ? (
          <Link
            href={`/library/${series.id}/${previous.id}`}
            className="library-adjacent-link"
          >
            <LocalizedText
              zh={`← ${previous.title}`}
              en={`← ${bookEnglishTitle(previous)}`}
            />
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/library/${series.id}/${next.id}`}
            className="library-adjacent-link"
          >
            <LocalizedText
              zh={`${next.episodeNumber ? `第 ${next.episodeNumber} 回 · ` : ""}${next.title} →`}
              en={`${next.episodeNumber ? `Ep. ${next.episodeNumber} · ` : ""}${bookEnglishTitle(next)} →`}
            />
          </Link>
        ) : upcomingNext ? (
          <span className="library-adjacent-upcoming">
            <LocalizedText
              zh={`${upcomingNext.episodeNumber ? `第 ${upcomingNext.episodeNumber} 回 · ` : ""}${upcomingNext.title} · 即将更新`}
              en={`${upcomingNext.episodeNumber ? `Ep. ${upcomingNext.episodeNumber} · ` : ""}${bookEnglishTitle(upcomingNext)} · Coming soon`}
            />
          </span>
        ) : (
          <span />
        )}
      </nav>

      <LibraryBookTools
        title={book.title}
        englishTitle={enTitle}
        pages={book.pages}
        shareUrl={toAbsoluteAppUrl(`/library/${series.id}/${book.id}`)}
      />

      {book.comingSoon ? null : <LibrarySubscribeCard />}

      {bookMetadata.personalizationEnabled ? (
        <section className="library-cta" aria-label="生成专属绘本">
          <h2>
            <LocalizedText
              zh="让孩子走进这个故事"
              en="Make your child the hero of this story"
            />
          </h2>
          <p>
            <LocalizedText
              zh={`生成一本以孩子为主角的「${book.title}」新编绘本，或写下任何一个小心愿，几分钟做成专属中英双语绘本。`}
              en={`Create a personalized retelling of "${enTitle}" starring your child, or start from any everyday wish in minutes.`}
            />
          </p>
          <Link href={personalizeHref} className="library-cta-btn">
            <LocalizedText
              zh="让孩子成为故事主角"
              en="Personalize This Story"
            />
          </Link>
        </section>
      ) : null}
    </main>
  );
}

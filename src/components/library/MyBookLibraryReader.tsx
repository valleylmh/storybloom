"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, PencilSimple } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import LocaleToggle from "@/components/i18n/LocaleToggle";
import LibraryBookExperience from "@/components/library/LibraryBookExperience";
import LibraryBookStickyTitle from "@/components/library/LibraryBookStickyTitle";
import LibraryBookTools from "@/components/library/LibraryBookTools";
import LibraryDetailBackLink from "@/components/library/LibraryDetailBackLink";
import { defaultNarrationMode } from "@/lib/reader/page-narration";
import { useAuth } from "@/hooks/useAuth";
import { useMySavedStories } from "@/hooks/useMySavedStories";
import { formatLocalizedSavedStorySubtitle } from "@/lib/i18n/locale";
import {
  findSavedStoryByRouteId,
  getSavedStoryKey,
  MY_BOOKS_SERIES_ACCENT,
  MY_BOOKS_SERIES_TITLE,
  myBookHref,
} from "@/lib/library/my-books";
import { openAccountStory } from "@/lib/sync/open-account-story";

export default function MyBookLibraryReader({ storyId }: { storyId: string }) {
  const { locale, t } = useLocale();
  const { session } = useAuth();
  const searchParams = useSearchParams();
  const autoplay = searchParams.get("autoplay") === "1";
  const { stories, playableStories, playlist, loading, error } = useMySavedStories();
  const [openingWorkbench, setOpeningWorkbench] = useState(false);

  const seriesTitle = t(MY_BOOKS_SERIES_TITLE, "My Books");
  const libraryLabel = t("绘本馆", "Library");
  const navLabel = t("页面导航", "Page navigation");

  const story =
    findSavedStoryByRouteId(playableStories, storyId) ??
    findSavedStoryByRouteId(stories, storyId);

  if (loading && !story) {
    return (
      <main className="library-page">
        <nav className="library-topbar" aria-label={navLabel}>
          <LibraryDetailBackLink fallbackHref="/library" fallbackLabel={libraryLabel} />
          <LocaleToggle variant="compact" />
        </nav>
        <section className="library-my-book-state" role="status">
          <h1>{t("正在翻开你的专属绘本…", "Opening your custom picture book…")}</h1>
          <p>
            {t(
              "马上就能开始翻页共读或睡前连播。",
              "Get ready to read together or start bedtime autoplay.",
            )}
          </p>
        </section>
      </main>
    );
  }

  if (!story || story.result.pages.length === 0) {
    return (
      <main className="library-page">
        <nav className="library-topbar" aria-label={navLabel}>
          <LibraryDetailBackLink fallbackHref="/library" fallbackLabel={libraryLabel} />
          <LocaleToggle variant="compact" />
        </nav>
        <section className="library-my-book-state">
          <h1>{t("暂时找不到这本专属绘本", "We couldn't find this custom book")}</h1>
          <p>
            {error ||
              t(
                "它可能保存在另一台设备或尚未同步到当前账号。",
                "It may be saved on another device or not yet synced to your account.",
              )}
          </p>
          <div className="library-my-book-state-actions">
            <Link href="/library" className="secondary-btn">
              <ArrowLeft aria-hidden="true" />
              {t("返回绘本馆", "Back to Library")}
            </Link>
            <Link href="/me/books" className="cta-btn">
              {t("查看我的绘本", "View My Books")}
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const storyKey = getSavedStoryKey(story);
  const title =
    story.result.coverTitle?.trim() || t("我的专属绘本", "My Picture Book");
  const currentIndex = playableStories.findIndex(
    (item) => getSavedStoryKey(item) === storyKey,
  );
  const previousStory =
    currentIndex > 0 ? playableStories[currentIndex - 1] : null;
  const nextStory =
    currentIndex >= 0 && currentIndex < playableStories.length - 1
      ? playableStories[currentIndex + 1]
      : null;
  const themeLead =
    story.result.input?.customTheme?.trim() ||
    story.result.input?.parentFacts?.trim() ||
    "";

  async function handleOpenWorkbench() {
    if (!story || openingWorkbench) return;
    setOpeningWorkbench(true);
    try {
      if (session && story.id !== story.clientStoryId) {
        await openAccountStory(story.result, session.user.id, story.id);
      } else {
        window.location.href = `/?mode=minimal&book=${encodeURIComponent(story.result.storyId)}`;
      }
    } finally {
      setOpeningWorkbench(false);
    }
  }

  return (
    <main className="library-page library-detail-page">
      <nav className="library-topbar" aria-label={navLabel}>
        <LibraryDetailBackLink fallbackHref="/library" fallbackLabel={libraryLabel} />
        <span className="library-topbar-mobile-title" title={title}>
          {title}
        </span>
        <div className="library-topbar-right">
          <span className="library-topbar-desktop-only">
            <LocaleToggle variant="compact" />
          </span>
          <button
            type="button"
            className="library-back library-my-book-edit-btn"
            disabled={openingWorkbench}
            onClick={() => void handleOpenWorkbench()}
          >
            <PencilSimple aria-hidden="true" />
            <span>
              {openingWorkbench
                ? t("正在打开工作台…", "Opening studio…")
                : t("在工作台编辑", "Edit in studio")}
            </span>
          </button>
        </div>
      </nav>

      <LibraryBookStickyTitle
        key={`sticky-title-my-book-${storyKey}`}
        title={title}
        titleId="library-book-title"
        fallbackHref="/library"
        fallbackLabel={seriesTitle}
      />

      <header className="library-hero library-book-hero">
        <p className="library-kicker" style={{ color: MY_BOOKS_SERIES_ACCENT }}>
          {seriesTitle} · {formatLocalizedSavedStorySubtitle(story, locale)}
        </p>
        <div className="library-book-title-row">
          <h1 id="library-book-title">{title}</h1>
        </div>
        {themeLead ? <p className="library-lead">{themeLead}</p> : null}
      </header>

      <LibraryBookExperience
        title={title}
        seriesTitle={seriesTitle}
        byline={story.result.edition?.byline || `StoryBloom · ${seriesTitle}`}
        dedication={
          story.result.edition?.dedication ||
          story.result.input?.dedication ||
          themeLead ||
          undefined
        }
        initialEdition={story.result.edition}
        pages={story.result.pages}
        accent={MY_BOOKS_SERIES_ACCENT}
        storyKey={`my-book:${storyKey}`}
        contentType="personalized"
        initialLanguageMode={defaultNarrationMode(story.result.input?.language)}
        contentId={storyKey}
        preferCloudTts
        playlist={playlist}
        autoStartOnMount={autoplay}
      />

      {previousStory || nextStory ? (
        <nav className="library-adjacent" aria-label={t("继续阅读", "Continue reading")}>
          {previousStory ? (
            <Link
              href={myBookHref(getSavedStoryKey(previousStory))}
              className="library-adjacent-link"
            >
              ← {previousStory.result.coverTitle}
            </Link>
          ) : (
            <span />
          )}
          {nextStory ? (
            <Link
              href={myBookHref(getSavedStoryKey(nextStory))}
              className="library-adjacent-link"
            >
              {nextStory.result.coverTitle} →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}

      <LibraryBookTools
        title={title}
        pages={story.result.pages}
        edition={story.result.edition}
        dedication={story.result.input?.dedication}
        onOpenWorkbench={() => void handleOpenWorkbench()}
      />
    </main>
  );
}

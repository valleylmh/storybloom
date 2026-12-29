"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowClockwise,
  BookOpenText,
  CaretDown,
  Check,
  ListBullets,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpinnerGap,
  Timer,
  X,
} from "@phosphor-icons/react";
import { CONTINUOUS_PLAYBACK_STORAGE_KEY } from "@/lib/reader/continuous-playback";
import {
  seriesAudioPlayer,
  shouldShowMiniAudioPlayer,
  type SeriesPlayerState,
} from "@/lib/reader/series-audio-player";
import {
  SLEEP_TIMER_BOOKS_DONE_MESSAGE,
  SLEEP_TIMER_OPTIONS,
  SLEEP_TIMER_TRIGGERED_MESSAGE,
  sleepTimer,
  type SleepTimerPresetId,
  type SleepTimerState,
} from "@/lib/reader/sleep-timer";
import { useLocale } from "@/components/i18n/LocaleProvider";
import {
  formatLocalizedSleepTimerCompact,
  formatLocalizedSleepTimerStatus,
  getLocalizedSleepTimerOptionLabel,
} from "@/lib/i18n/locale";
import styles from "./GlobalMiniAudioPlayer.module.css";

type DisplayMode = "bar" | "bubble";

const BUBBLE_RING_RADIUS = 25;
const BUBBLE_RING_CIRCUMFERENCE = 2 * Math.PI * BUBBLE_RING_RADIUS;

export default function GlobalMiniAudioPlayer() {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { locale, isEn, t } = useLocale();
  const [playerState, setPlayerState] = useState<SeriesPlayerState | null>(null);
  const [displayMode, setDisplayMode] = useState<DisplayMode>("bar");
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [sleepTimerOpen, setSleepTimerOpen] = useState(false);
  const [sleepTimerState, setSleepTimerState] = useState<SleepTimerState>(() =>
    sleepTimer.getState(),
  );
  const previousPhaseRef = useRef<SeriesPlayerState["phase"]>("idle");
  const activeItemRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    setSleepTimerState(sleepTimer.getState());
    return sleepTimer.subscribe(setSleepTimerState);
  }, []);

  useEffect(() => {
    const apply = (next: SeriesPlayerState) => {
      if (next.phase === "idle") {
        setDisplayMode("bar");
        setPlaylistOpen(false);
        setSleepTimerOpen(false);
      } else if (previousPhaseRef.current === "idle") {
        setDisplayMode("bar");
      }
      previousPhaseRef.current = next.phase;
      setPlayerState(next);
    };
    seriesAudioPlayer.hydratePersistedSession();
    apply(seriesAudioPlayer.getState());
    return seriesAudioPlayer.subscribe(apply);
  }, []);

  useEffect(() => {
    setPlaylistOpen(false);
    setSleepTimerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!playlistOpen && !sleepTimerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPlaylistOpen(false);
        setSleepTimerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    const scrollTimer = playlistOpen
      ? window.setTimeout(() => {
          activeItemRef.current?.scrollIntoView?.({ block: "center" });
        }, 0)
      : null;
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
    };
  }, [playlistOpen, sleepTimerOpen]);

  if (!playerState || !shouldShowMiniAudioPlayer(playerState, pathname)) {
    return null;
  }

  const isAnnouncing =
    playerState.phase === "announcing" && Boolean(playerState.pendingTarget);
  const displayTitle = isAnnouncing
    ? isEn
      ? `Up next: ${playerState.pendingTarget!.title}`
      : `即将播放：${playerState.pendingTarget!.title}`
    : playerState.bookTitle;
  const displayCover =
    (isAnnouncing ? playerState.pendingTarget?.cover : undefined) ??
    playerState.bookCover;
  const targetHref =
    (isAnnouncing ? playerState.pendingTarget?.href : undefined) ??
    playerState.bookHref;

  const pageLabel =
    playerState.totalPages > 0
      ? isEn
        ? `Page ${playerState.pageIndex + 1}/${playerState.totalPages}`
        : `第 ${playerState.pageIndex + 1}/${playerState.totalPages} 页`
      : "";

  const localizedSleepTriggeredMessage = t(
    SLEEP_TIMER_TRIGGERED_MESSAGE,
    "Sleep timer ended · playback paused",
  );
  const localizedSleepBooksDoneMessage = t(
    SLEEP_TIMER_BOOKS_DONE_MESSAGE,
    "Sleep timer finished · goodnight",
  );

  const subtitle = isAnnouncing
    ? t("正在语音提示，播报完自动播放", "Announcing next story…")
    : playerState.phase === "loading"
      ? isEn
        ? `Preparing${pageLabel ? ` ${pageLabel}` : ""}…`
        : `正在准备${pageLabel ? ` ${pageLabel}` : ""}…`
      : playerState.phase === "paused"
        ? playerState.message === SLEEP_TIMER_TRIGGERED_MESSAGE
          ? localizedSleepTriggeredMessage
          : isEn
            ? `Paused${pageLabel ? ` · ${pageLabel}` : ""}`
            : `已暂停${pageLabel ? ` · ${pageLabel}` : ""}`
        : playerState.phase === "ended"
          ? playerState.message === SLEEP_TIMER_BOOKS_DONE_MESSAGE
            ? localizedSleepBooksDoneMessage
            : playerState.message === SLEEP_TIMER_TRIGGERED_MESSAGE
              ? localizedSleepTriggeredMessage
              : t("已播完 · 点击重新播放", "Finished · Tap to replay")
          : playerState.phase === "error"
            ? t("播放中断 · 点击重试", "Playback paused · Tap to retry")
            : [playerState.seriesTitle, pageLabel].filter(Boolean).join(" · ") ||
              t("正在朗读", "Playing story");

  const isPlaying =
    playerState.phase === "playing" || playerState.phase === "announcing";
  const isLoading = playerState.phase === "loading";
  const isInactivePhase =
    playerState.phase === "paused" ||
    playerState.phase === "ended" ||
    playerState.phase === "error";
  const progressRatio = Math.max(0, Math.min(1, playerState.bookProgressRatio));
  const progressPercent = Math.round(progressRatio * 100);
  const hasPlaylist = playerState.playlist.length > 0;

  const navigateToPlayCurrent = () => {
    if (!targetHref) return;
    if (playerState.bookId) {
      try {
        sessionStorage.setItem(
          "storybloom.next-book",
          JSON.stringify({
            id: playerState.bookId,
            language: playerState.languageMode,
            at: Date.now(),
          }),
        );
      } catch {
        // Optional handoff storage.
      }
    }
    router.push(targetHref);
  };

  const handlePrimaryClick = () => {
    if (isLoading) return;
    if (isPlaying) {
      seriesAudioPlayer.pause();
      return;
    }
    if (playerState.phase === "paused") {
      void seriesAudioPlayer.resume().then((started) => {
        if (!started) navigateToPlayCurrent();
      });
      return;
    }
    const replayed = seriesAudioPlayer.replayCurrentBook(0, 0);
    if (!replayed) {
      navigateToPlayCurrent();
    }
  };

  const handleNextClick = () => {
    if (isAnnouncing) {
      seriesAudioPlayer.playPendingTargetNow();
      return;
    }
    seriesAudioPlayer.skipToAdjacentBook(1);
  };

  const handleSelectPlaylistBook = (bookId: string, href: string) => {
    const started = seriesAudioPlayer.playPlaylistBook(bookId);
    if (!started) {
      setPlaylistOpen(false);
      router.push(href);
    }
  };

  const handleToggleContinuous = (enabled: boolean) => {
    seriesAudioPlayer.setContinuousPlayback(enabled);
    try {
      localStorage.setItem(CONTINUOUS_PLAYBACK_STORAGE_KEY, String(enabled));
    } catch {
      // Session state remains active without storage.
    }
  };

  const handleCloseAll = () => {
    setPlaylistOpen(false);
    setSleepTimerOpen(false);
    setDisplayMode("bar");
    seriesAudioPlayer.stop();
  };

  const allowMultiBookTimer = playerState.playlist.length > 1;
  const sleepTimerOptions = SLEEP_TIMER_OPTIONS.filter(
    (option) => allowMultiBookTimer || !option.requiresMultiBook,
  );
  const sleepTimerActive = sleepTimerState.mode !== "off";
  const sleepTimerBadge = formatLocalizedSleepTimerCompact(sleepTimerState, locale);
  const sleepTimerStatusText = formatLocalizedSleepTimerStatus(sleepTimerState, locale);

  const handleSelectSleepTimer = (presetId: SleepTimerPresetId) => {
    sleepTimer.setPreset(presetId);
    setSleepTimerOpen(false);
  };

  const canGoNext = isAnnouncing || playerState.hasNextBook;
  const canGoPrev = !isAnnouncing && playerState.hasPreviousBook;
  const showAdjacentControls = hasPlaylist && playerState.playlist.length > 1;

  const primaryLabel = isLoading
    ? t("正在准备音频", "Preparing audio")
    : isPlaying
      ? t("暂停播放", "Pause")
      : playerState.phase === "paused"
        ? t("继续播放", "Resume")
        : t("重新播放", "Replay");

  if (displayMode === "bubble") {
    const ringOffset = BUBBLE_RING_CIRCUMFERENCE * (1 - progressRatio);
    const bubbleStatusText = isAnnouncing
      ? t("正在语音提示下一本", "Announcing next book")
      : playerState.phase === "playing"
        ? isEn
          ? `Playing ${pageLabel}`.trim()
          : `正在播放 ${pageLabel}`
        : playerState.phase === "paused"
          ? t("已暂停", "Paused")
          : playerState.phase === "ended"
            ? t("已播完", "Finished")
            : t("音频播放器", "Audio player");

    return (
      <div
        className={`global-mini-audio-player global-mini-audio-player-bubble ${styles.bubbleWrap}`}
        data-playback-phase={playerState.phase}
      >
        <button
          type="button"
          className={styles.bubbleBtn}
          aria-label={
            isEn
              ? `Expand mini player: ${displayTitle} (${bubbleStatusText})`
              : `展开迷你播放器：${displayTitle}（${bubbleStatusText}）`
          }
          title={isEn ? `Expand player: ${displayTitle}` : `展开播放器：${displayTitle}`}
          onClick={() => setDisplayMode("bar")}
        >
          <svg
            className={styles.bubbleRing}
            viewBox="0 0 56 56"
            aria-hidden="true"
          >
            <circle
              className={styles.bubbleRingTrack}
              cx="28"
              cy="28"
              r={BUBBLE_RING_RADIUS}
            />
            <circle
              className={styles.bubbleRingFill}
              cx="28"
              cy="28"
              r={BUBBLE_RING_RADIUS}
              strokeDasharray={BUBBLE_RING_CIRCUMFERENCE}
              strokeDashoffset={ringOffset}
            />
          </svg>
          <span
            className={`${styles.bubbleCover} ${
              isPlaying ? styles.bubbleCoverSpinning : ""
            }`}
            aria-hidden="true"
          >
            {displayCover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={displayCover} alt="" />
            ) : (
              <BookOpenText size={21} weight="duotone" />
            )}
          </span>
          <span
            className={`${styles.bubbleBadge} ${
              isInactivePhase ? styles.bubbleBadgeMuted : ""
            }`}
            aria-hidden="true"
          >
            {isLoading ? (
              <SpinnerGap size={11} className={styles.spinner} />
            ) : playerState.phase === "playing" ? (
              <span className={styles.bubbleEqualizer}>
                <i />
                <i />
                <i />
              </span>
            ) : isAnnouncing ? (
              <SpeakerHigh size={11} weight="fill" />
            ) : playerState.phase === "ended" ? (
              <ArrowClockwise size={11} weight="bold" />
            ) : (
              <Play size={10} weight="fill" />
            )}
          </span>
        </button>
      </div>
    );
  }

  return (
    <>
      {playlistOpen || sleepTimerOpen ? (
        <div
          className={styles.backdrop}
          aria-hidden="true"
          onClick={() => {
            setPlaylistOpen(false);
            setSleepTimerOpen(false);
          }}
        />
      ) : null}

      <aside
        className={`global-mini-audio-player global-mini-audio-player-bar ${styles.dockWrap}`}
        aria-label={t("迷你绘本播放器", "Mini story audio player")}
        data-playback-phase={playerState.phase}
      >
        {sleepTimerOpen ? (
          <section
            className={styles.sheet}
            role="dialog"
            aria-label={t("定时关闭", "Sleep timer")}
          >
            <header className={styles.sheetHeader}>
              <div className={styles.sheetHeading}>
                <strong>{t("定时关闭", "Sleep timer")}</strong>
                <small>{sleepTimerStatusText}</small>
              </div>
              <div className={styles.sheetHeaderActions}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sleepTimerActive}
                  aria-label={
                    sleepTimerActive
                      ? t("关闭定时", "Turn off sleep timer")
                      : t("开启定时", "Turn on sleep timer")
                  }
                  className={`${styles.sleepTimerSwitch} ${
                    sleepTimerActive ? styles.sleepTimerSwitchOn : ""
                  }`}
                  onClick={() => sleepTimer.toggle(allowMultiBookTimer)}
                >
                  <span className={styles.sleepTimerSwitchThumb} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.sheetCloseBtn}
                  aria-label={t("收起定时关闭", "Close sleep timer")}
                  onClick={() => setSleepTimerOpen(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className={styles.sleepTimerSheetBody}>
              <div
                className={styles.sleepTimerGrid}
                role="group"
                aria-label={t("定时关闭选项", "Sleep timer options")}
              >
                {sleepTimerOptions.map((option) => {
                  const selected =
                    sleepTimerActive && sleepTimerState.presetId === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={`${styles.sleepTimerOption} ${
                        selected ? styles.sleepTimerOptionSelected : ""
                      }`}
                      aria-pressed={selected}
                      onClick={() =>
                        handleSelectSleepTimer(selected ? "off" : option.id)
                      }
                    >
                      <span>{getLocalizedSleepTimerOptionLabel(option, locale)}</span>
                      {selected ? <Check size={14} weight="bold" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
              <p className={styles.sleepTimerHint}>
                {t(
                  "按分钟定时到期前，音量会温和淡出 3 秒后暂停。",
                  "Timed sessions fade out gently over 3 seconds before pausing.",
                )}
              </p>
            </div>
          </section>
        ) : null}

        {playlistOpen && hasPlaylist ? (
          <section
            className={styles.sheet}
            role="dialog"
            aria-label={t("绘本播放列表", "Story playlist")}
          >
            <header className={styles.sheetHeader}>
              <div className={styles.sheetHeading}>
                <strong>{playerState.seriesTitle || t("当前播放列表", "Current playlist")}</strong>
                <small>
                  {isEn
                    ? `${playerState.playlist.length} ${playerState.playlist.length === 1 ? "book" : "books"}`
                    : `共 ${playerState.playlist.length} 本`}
                </small>
              </div>
              <div className={styles.sheetHeaderActions}>
                <button
                  type="button"
                  className={`${styles.sheetTimerBtn} ${
                    sleepTimerActive ? styles.sheetTimerBtnActive : ""
                  }`}
                  aria-label={t("定时关闭", "Sleep timer")}
                  title={t("定时关闭", "Sleep timer")}
                  onClick={() => {
                    setPlaylistOpen(false);
                    setSleepTimerOpen(true);
                  }}
                >
                  <Timer size={15} weight={sleepTimerActive ? "fill" : "regular"} aria-hidden="true" />
                  <span>{sleepTimerBadge || t("定时", "Timer")}</span>
                </button>
                <button
                  type="button"
                  className={styles.sheetStopBtn}
                  onClick={handleCloseAll}
                >
                  {t("关闭播放器", "Stop player")}
                </button>
                <button
                  type="button"
                  className={styles.sheetCloseBtn}
                  aria-label={t("收起播放列表", "Close playlist")}
                  onClick={() => setPlaylistOpen(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </header>

            <label className={styles.sheetToggle}>
              <input
                type="checkbox"
                checked={playerState.continuousPlayback}
                onChange={(event) => handleToggleContinuous(event.target.checked)}
              />
              <span>
                {t(
                  "连续播放：听完后语音提示并播放同系列下一本",
                  "Autoplay next: announce and play the next book in this series",
                )}
              </span>
            </label>

            <ol className={styles.sheetList}>
              {playerState.playlist.map((item, index) => {
                const isCurrent = item.id === playerState.bookId;
                const isPendingNext =
                  isAnnouncing && playerState.pendingTarget?.id === item.id;
                const itemStatus = isPendingNext
                  ? t("即将播放", "Up next")
                  : isCurrent
                    ? playerState.phase === "playing"
                      ? t("正在播放", "Playing")
                      : playerState.phase === "paused"
                        ? t("已暂停", "Paused")
                        : playerState.phase === "ended"
                          ? t("已播完", "Finished")
                          : playerState.phase === "loading"
                            ? t("准备中…", "Preparing…")
                            : t("当前绘本", "Current book")
                    : null;

                return (
                  <li
                    key={item.id}
                    ref={isCurrent ? activeItemRef : undefined}
                    className={`${styles.sheetItem} ${
                      isCurrent ? styles.sheetItemActive : ""
                    }`}
                  >
                    <button
                      type="button"
                      className={styles.sheetItemPlayBtn}
                      aria-current={isCurrent ? "true" : undefined}
                      onClick={() => handleSelectPlaylistBook(item.id, item.href)}
                    >
                      <span className={styles.sheetIndex} aria-hidden="true">
                        {isCurrent && playerState.phase === "playing" ? (
                          <span className={styles.equalizer}>
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : (
                          index + 1
                        )}
                      </span>
                      <span className={styles.sheetCover} aria-hidden="true">
                        <span>{item.title.slice(0, 1)}</span>
                        {item.cover ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.cover}
                            alt=""
                            loading="lazy"
                            onError={(event) => {
                              event.currentTarget.hidden = true;
                            }}
                          />
                        ) : null}
                      </span>
                      <span className={styles.sheetCopy}>
                        <span className={styles.sheetTitle}>{item.title}</span>
                        {itemStatus ? (
                          <span className={styles.sheetStatus}>{itemStatus}</span>
                        ) : null}
                      </span>
                    </button>

                    <Link
                      href={item.href}
                      prefetch={false}
                      className={styles.sheetOpenLink}
                      aria-label={
                        isEn
                          ? `Open book page for "${item.title}"`
                          : `查看《${item.title}》绘本页`
                      }
                      title={t("查看绘本页", "Open book page")}
                      onClick={() => setPlaylistOpen(false)}
                    >
                      <BookOpenText size={17} aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ol>
          </section>
        ) : null}

        <div className={styles.dock}>
          <div className={styles.progressTrack} aria-hidden="true">
            <div
              className={styles.progressFill}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className={styles.inner}>
            <Link
              href={targetHref}
              className={styles.bookLink}
              aria-label={
                isEn
                  ? `Return to playing book: ${playerState.bookTitle}`
                  : `回到正在播放的绘本：${playerState.bookTitle}`
              }
            >
              <span className={styles.cover} aria-hidden="true">
                {displayCover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={displayCover} alt="" />
                ) : (
                  <BookOpenText size={21} weight="duotone" />
                )}
              </span>
              <span className={styles.copy}>
                <strong className={styles.title}>{displayTitle}</strong>
                <span className={styles.meta}>
                  {playerState.phase === "playing" ? (
                    <span className={styles.equalizer} aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : isAnnouncing ? (
                    <SpeakerHigh
                      size={13}
                      weight="fill"
                      className={styles.speakerIcon}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className={styles.metaText}>{subtitle}</span>
                </span>
              </span>
            </Link>

            <div className={styles.controls}>
              <div
                className={styles.transport}
                role="group"
                aria-label={t("播放控制", "Playback controls")}
              >
                {showAdjacentControls ? (
                  <button
                    type="button"
                    className={`${styles.controlBtn} ${styles.adjacentBtn}`}
                    aria-label={t("播放上一本", "Previous book")}
                    title={t("播放上一本", "Previous book")}
                    disabled={!canGoPrev}
                    onClick={() => seriesAudioPlayer.skipToAdjacentBook(-1)}
                  >
                    <SkipBack size={16} weight="fill" aria-hidden="true" />
                  </button>
                ) : null}

                <button
                  type="button"
                  className={styles.primaryBtn}
                  aria-label={primaryLabel}
                  title={primaryLabel}
                  disabled={isLoading}
                  onClick={handlePrimaryClick}
                >
                  {isLoading ? (
                    <SpinnerGap size={19} className={styles.spinner} aria-hidden="true" />
                  ) : isPlaying ? (
                    <Pause size={18} weight="fill" aria-hidden="true" />
                  ) : playerState.phase === "ended" ? (
                    <ArrowClockwise size={18} weight="bold" aria-hidden="true" />
                  ) : (
                    <Play size={18} weight="fill" aria-hidden="true" />
                  )}
                </button>

                {showAdjacentControls ? (
                  <button
                    type="button"
                    className={`${styles.controlBtn} ${styles.adjacentBtn}`}
                    aria-label={
                      isAnnouncing
                        ? t("立即播放下一本", "Play next book now")
                        : t("播放下一本", "Next book")
                    }
                    title={
                      isAnnouncing
                        ? t("立即播放下一本", "Play next book now")
                        : t("播放下一本", "Next book")
                    }
                    disabled={!canGoNext}
                    onClick={handleNextClick}
                  >
                    <SkipForward size={16} weight="fill" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              {hasPlaylist ? (
                <button
                  type="button"
                  className={`${styles.controlBtn} ${
                    playlistOpen ? styles.controlBtnActive : ""
                  }`}
                  aria-label={t("打开播放列表", "Open playlist")}
                  title={t("播放列表", "Playlist")}
                  aria-expanded={playlistOpen}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setSleepTimerOpen(false);
                    setPlaylistOpen((open) => !open);
                  }}
                >
                  <ListBullets size={17} weight="bold" aria-hidden="true" />
                </button>
              ) : null}

              <button
                type="button"
                className={`${styles.controlBtn} ${
                  sleepTimerActive ? styles.timerBtnActive : styles.mobileHideTimerWhenOff
                } ${sleepTimerOpen ? styles.controlBtnActive : ""}`}
                aria-label={
                  sleepTimerActive
                    ? isEn
                      ? `Sleep timer: ${sleepTimerStatusText}`
                      : `定时关闭：${sleepTimerStatusText}`
                    : t("定时关闭", "Sleep timer")
                }
                title={
                  sleepTimerActive
                    ? isEn
                      ? `Sleep timer: ${sleepTimerStatusText}`
                      : `定时关闭：${sleepTimerStatusText}`
                    : t("定时关闭", "Sleep timer")
                }
                aria-expanded={sleepTimerOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  setPlaylistOpen(false);
                  setSleepTimerOpen((open) => !open);
                }}
              >
                <Timer
                  size={sleepTimerActive ? 15 : 17}
                  weight={sleepTimerActive ? "fill" : "regular"}
                  aria-hidden="true"
                />
                {sleepTimerBadge ? (
                  <span className={styles.timerBadge}>{sleepTimerBadge}</span>
                ) : null}
              </button>

              <button
                type="button"
                className={`${styles.controlBtn} ${
                  isInactivePhase ? styles.mobileHideMinimizeWhenIdle : ""
                }`}
                aria-label={t("收起为悬浮气泡", "Minimize to floating bubble")}
                title={t("收起为悬浮气泡", "Minimize to floating bubble")}
                onClick={() => {
                  setPlaylistOpen(false);
                  setDisplayMode("bubble");
                }}
              >
                <CaretDown size={16} weight="bold" aria-hidden="true" />
              </button>

              <button
                type="button"
                className={`${styles.closeBtn} ${
                  isInactivePhase ? "" : styles.desktopOnlyClose
                }`}
                aria-label={t("关闭播放器并停止播放", "Close player and stop playback")}
                title={t("关闭播放器", "Close player")}
                onClick={handleCloseAll}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

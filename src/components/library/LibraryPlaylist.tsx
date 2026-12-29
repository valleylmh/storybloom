"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import Link from "next/link";
import Image from "next/image";
import { ListBullets, Repeat, RepeatOnce, Shuffle, X } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PlaybackOrderMode } from "@/lib/reader/continuous-playback";
import { seriesAudioPlayer } from "@/lib/reader/series-audio-player";

export default function LibraryPlaylist({
  books,
  currentId,
  playing = false,
}: {
  books: Array<{
    id: string;
    title: string;
    englishTitle?: string;
    href: string;
    cover?: string;
  }>;
  currentId: string;
  playing?: boolean;
}) {
  const { isEn, t } = useLocale();
  const [open, setOpen] = useState(false);
  const [activePlaybackBookId, setActivePlaybackBookId] = useState<string | null>(null);
  const [activePlaybackPhase, setActivePlaybackPhase] = useState<string>("idle");
  const [playbackOrderMode, setPlaybackOrderMode] = useState<PlaybackOrderMode>(
    () => seriesAudioPlayer.getState().playbackOrderMode,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeItemRef = useRef<HTMLLIElement>(null);
  const titleId = useId();

  useEffect(() => {
    seriesAudioPlayer.hydratePlaybackOrderMode();
    const sync = () => {
      const snapshot = seriesAudioPlayer.getState();
      setActivePlaybackBookId(snapshot.bookId);
      setActivePlaybackPhase(snapshot.phase);
      setPlaybackOrderMode(snapshot.playbackOrderMode);
    };
    sync();
    return seriesAudioPlayer.subscribe(sync);
  }, []);

  const playbackOrderLabel =
    playbackOrderMode === "single"
      ? t("单本循环", "Repeat one")
      : playbackOrderMode === "shuffle"
        ? t("随机播放", "Shuffle")
        : t("列表循环", "Repeat all");

  const playingBookInList =
    activePlaybackPhase !== "idle" &&
    activePlaybackBookId &&
    books.some((item) => item.id === activePlaybackBookId)
      ? activePlaybackBookId
      : null;

  const focusBookId = playingBookInList ?? currentId;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    const frameId = window.requestAnimationFrame(() => {
      activeItemRef.current?.scrollIntoView?.({
        block: "center",
        inline: "nearest",
      });
    });

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.cancelAnimationFrame(frameId);
    };
  }, [open, focusBookId]);

  const closeModal = () => {
    setOpen(false);
  };

  return (
    <div className="library-book-playlist">
      <button
        ref={triggerRef}
        type="button"
        className={`library-reader-icon-btn ${open ? "is-active" : ""}`}
        aria-label={t("播放列表", "Playlist")}
        title={t("播放列表", "Playlist")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <ListBullets aria-hidden="true" />
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              className="library-playlist-backdrop"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  closeModal();
                }
              }}
            >
              <div
                className="library-playlist-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
              >
                <header className="library-playlist-header">
                  <div className="library-playlist-heading">
                    <strong id={titleId}>{t("播放列表", "Playlist")}</strong>
                    <small>
                      {t(
                        `同系列 · 共 ${books.length} 本`,
                        `${books.length} books in this series`,
                      )}
                    </small>
                  </div>
                  <div className="library-playlist-header-actions">
                    <button
                      type="button"
                      className={`library-playlist-order-btn ${
                        playbackOrderMode !== "list" ? "is-active" : ""
                      }`}
                      aria-label={t(
                        `播放模式：${playbackOrderLabel}，点击切换`,
                        `Playback mode: ${playbackOrderLabel}. Click to switch`,
                      )}
                      title={playbackOrderLabel}
                      onClick={() => seriesAudioPlayer.cyclePlaybackOrderMode()}
                    >
                      {playbackOrderMode === "single" ? (
                        <RepeatOnce size={15} weight="bold" aria-hidden="true" />
                      ) : playbackOrderMode === "shuffle" ? (
                        <Shuffle size={15} weight="bold" aria-hidden="true" />
                      ) : (
                        <Repeat size={15} weight="regular" aria-hidden="true" />
                      )}
                      <span>{playbackOrderLabel}</span>
                    </button>
                    <button
                      type="button"
                      className="library-reader-settings-close"
                      aria-label={t("关闭播放列表", "Close playlist")}
                      onClick={closeModal}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </div>
                </header>

                <nav
                  className="library-playlist-body"
                  aria-label={t("同系列绘本播放列表", "Books in this series")}
                >
                  <ol>
                    {books.map((item, index) => {
                      const isCurrentPage = item.id === currentId;
                      const isFocused = item.id === focusBookId;
                      const isActivelyPlaying =
                        (item.id === playingBookInList &&
                          (activePlaybackPhase === "playing" ||
                            activePlaybackPhase === "announcing")) ||
                        (isCurrentPage && playing);
                      const statusText = isActivelyPlaying
                        ? t("正在播放", "Playing")
                        : isCurrentPage
                          ? t("当前绘本", "Current book")
                          : item.id === playingBookInList
                            ? t("已暂停", "Paused")
                            : null;

                      return (
                        <li
                          key={item.id}
                          ref={isFocused ? activeItemRef : undefined}
                        >
                          <Link
                            href={item.href}
                            prefetch={false}
                            className={isFocused ? "is-active-book" : undefined}
                            aria-current={isCurrentPage ? "page" : undefined}
                            onClick={closeModal}
                          >
                            <span
                              className="library-playlist-index"
                              aria-hidden="true"
                            >
                              {index + 1}
                            </span>
                            <span
                              className="library-playlist-cover"
                              aria-hidden="true"
                            >
                              <span aria-hidden="true">
                                {((isEn && item.englishTitle) || item.title).slice(
                                  0,
                                  1,
                                )}
                              </span>
                              {item.cover ? (
                                <Image
                                  src={item.cover}
                                  alt=""
                                  width={64}
                                  height={64}
                                  sizes="64px"
                                  loading="lazy"
                                  onError={(event) => {
                                    event.currentTarget.hidden = true;
                                  }}
                                />
                              ) : null}
                            </span>
                            <span className="library-playlist-copy">
                              <span>
                                {(isEn && item.englishTitle) || item.title}
                              </span>
                              {statusText ? <small>{statusText}</small> : null}
                            </span>
                            {isFocused ? (
                              <span
                                className={`library-playlist-equalizer${
                                  isActivelyPlaying ? " is-playing" : ""
                                }`}
                                aria-hidden="true"
                              >
                                <i />
                                <i />
                                <i />
                                <i />
                              </span>
                            ) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ol>
                </nav>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

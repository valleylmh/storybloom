"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import Link from "next/link";
import Image from "next/image";
import { ListBullets, X } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeItemRef = useRef<HTMLLIElement>(null);
  const titleId = useId();

  useEffect(() => {
    const sync = () => {
      const snapshot = seriesAudioPlayer.getState();
      setActivePlaybackBookId(snapshot.bookId);
      setActivePlaybackPhase(snapshot.phase);
    };
    sync();
    return seriesAudioPlayer.subscribe(sync);
  }, []);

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
                  <button
                    type="button"
                    className="library-reader-settings-close"
                    aria-label={t("关闭播放列表", "Close playlist")}
                    onClick={closeModal}
                  >
                    <X aria-hidden="true" />
                  </button>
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

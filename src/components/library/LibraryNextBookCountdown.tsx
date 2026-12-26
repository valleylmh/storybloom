"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useRef, useState } from "react";
import { SpeakerHigh } from "@phosphor-icons/react";
import type { BrowserNarrationMode } from "@/lib/browser-narration";
import {
  NEXT_BOOK_COUNTDOWN_SECONDS,
  startNextBookCountdown,
} from "@/lib/reader/continuous-playback";
import { speakAnnouncementInForeground } from "@/lib/reader/next-book-announcement";

export default function LibraryNextBookCountdown({
  title,
  englishTitle,
  languageMode = "zh",
  announcementText,
  announcementPlaying = false,
  onComplete,
  onCancel,
}: {
  title: string;
  englishTitle?: string;
  languageMode?: BrowserNarrationMode;
  announcementText?: string | null;
  announcementPlaying?: boolean;
  onComplete: () => void;
  onCancel: () => void;
}) {
  const { t, isEn } = useLocale();
  const [seconds, setSeconds] = useState(NEXT_BOOK_COUNTDOWN_SECONDS);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stopCountdownRef = useRef<(() => void) | null>(null);
  const stopSpeechRef = useRef<(() => void) | null>(null);
  const settledRef = useRef(false);
  const completeRef = useRef(onComplete);
  useEffect(() => { completeRef.current = onComplete; }, [onComplete]);

  const cleanupTimers = () => {
    stopCountdownRef.current?.();
    stopCountdownRef.current = null;
    stopSpeechRef.current?.();
    stopSpeechRef.current = null;
  };

  const complete = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    cleanupTimers();
    onComplete();
  };
  const cancel = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    cleanupTimers();
    onCancel();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    settledRef.current = false;

    const openWhenVisible = () => {
      if (document.visibilityState === "hidden" || dialog.open) return;
      try {
        dialog.showModal();
        document.body.style.overflow = "hidden";
      } catch {
        // Ignore modal errors if dialog cannot open while hidden.
      }
    };

    openWhenVisible();
    document.addEventListener("visibilitychange", openWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", openWhenVisible);
      cleanupTimers();
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    cleanupTimers();
    if (announcementPlaying) return;
    // Keep a minimum cancellation window, but never cut off a long title.
    let elapsed = false;
    let finished = false;
    const advance = () => {
      if (!elapsed || !finished || settledRef.current) return;
      settledRef.current = true;
      cleanupTimers();
      completeRef.current();
    };
    stopSpeechRef.current = speakAnnouncementInForeground(
      { title, englishTitle },
      languageMode,
      () => { finished = true; advance(); },
    );
    stopCountdownRef.current = startNextBookCountdown(setSeconds, () => {
      elapsed = true;
      if (!finished) setSeconds(0);
      advance();
    });
    return cleanupTimers;
  }, [announcementPlaying, englishTitle, languageMode, title]);

  return (
    <dialog
      ref={dialogRef}
      className="library-next-book-dialog"
      aria-labelledby="library-next-book-title"
      aria-describedby="library-next-book-countdown"
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <p className="library-next-book-kicker">{t("即将播放下一本故事", "Up next")}</p>
      <h2 id="library-next-book-title">{isEn && englishTitle || title}</h2>
      <p id="library-next-book-countdown" className="library-next-book-countdown" role="status" aria-atomic="true">
        {announcementPlaying || seconds === 0 ? (
          <>
            <strong className="library-next-book-speaking" aria-hidden="true">
              <SpeakerHigh weight="fill" />
            </strong>
            <span>{announcementText ? t(`正在语音提示：${announcementText}`, announcementText) : t("正在语音提示，播报完自动播放", "Starting after the announcement")}</span>
          </>
        ) : (
          <>
            <strong>{seconds}</strong>
            <span>{t("秒后自动播放", "seconds until playback")}</span>
          </>
        )}
      </p>
      <div className="library-next-book-actions">
        <button type="button" onClick={cancel} autoFocus>{t("取消连播", "Cancel")}</button>
        <button type="button" className="library-next-book-play" onClick={complete}>{t("立即播放", "Play now")}</button>
      </div>
    </dialog>
  );
}

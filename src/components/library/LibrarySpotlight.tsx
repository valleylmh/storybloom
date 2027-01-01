"use client";

import Image from "next/image";
import Link from "./LibraryLink";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type TransitionEvent,
} from "react";
import {
  BookOpenText,
  CaretLeft,
  CaretRight,
  Headphones,
  MoonStars,
  Pause,
  SpinnerGap,
} from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { pickBrowserVoice } from "@/lib/browser-narration";
import { applyPlaybackSpeed, getPlaybackSpeed, subscribePlaybackSpeed } from "@/lib/reader/playback-speed";
import { seriesAudioPlayer } from "@/lib/reader/series-audio-player";
import styles from "./LibraryHome.module.css";

const AUTOPLAY_INTERVAL_MS = 6000;
const SWIPE_INTENT_THRESHOLD_PX = 8;
const SWIPE_FLICK_MIN_PX = 24;
const SWIPE_FLICK_VELOCITY = 0.35;
const SLIDE_TRANSITION_MS = 380;

export type LibraryPick = {
  title: string;
  enTitle?: string;
  href: string;
  cover: string;
  description: string;
  enDescription?: string;
  series: string;
  enSeries?: string;
  age: { min: number; max: number };
  minutes: number;
  audio?: { url: string; end: number };
  enSample?: string;
  enAudio?: { url: string; end: number };
};

type CarouselSlide = {
  key: string;
  pick: LibraryPick;
  realIndex: number;
  isClone: boolean;
};

function Sample({
  audio,
  onActiveChange,
}: {
  audio: NonNullable<LibraryPick["audio"]> | { text: string };
  onActiveChange?: (active: boolean) => void;
}) {
  const { t } = useLocale();
  const player = useRef<HTMLAudioElement>(null);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const stopSpeech = useCallback(() => {
    if (!speech.current) return;
    speech.current = null;
    window.speechSynthesis.cancel();
    setState("idle");
  }, []);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const active = state === "loading" || state === "playing";

  useEffect(() => {
    onActiveChange?.(active);
    return () => {
      onActiveChange?.(false);
    };
  }, [active, onActiveChange]);

  useEffect(() => {
    const element = player.current!;
    const unsubscribeSpeed = subscribePlaybackSpeed(() => applyPlaybackSpeed(element));
    const unsubscribe = seriesAudioPlayer.subscribe((next) => {
      if (next.phase === "playing" || next.phase === "announcing") {
        element.pause();
        stopSpeech();
      }
    });
    return () => {
      unsubscribe();
      unsubscribeSpeed();
      stopSpeech();
      element.pause();
    };
  }, [stopSpeech]);

  function toggle() {
    const element = player.current!;
    if (active) {
      stopSpeech();
      element.pause();
      setState("idle");
      return;
    }
    seriesAudioPlayer.pause();
    if ("text" in audio) {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        setState("error");
        return;
      }
      const sample = new SpeechSynthesisUtterance(audio.text);
      sample.lang = "en-US";
      sample.voice = pickBrowserVoice(window.speechSynthesis.getVoices(), "en-US");
      sample.rate = 0.92 * getPlaybackSpeed();
      speech.current = sample;
      setState("loading");
      sample.onstart = () => { if (speech.current === sample) setState("playing"); };
      sample.onend = sample.onerror = (event: SpeechSynthesisEvent) => {
        if (speech.current !== sample) return;
        speech.current = null;
        setState(event.type === "error" ? "error" : "idle");
      };
      window.speechSynthesis.speak(sample);
      return;
    }
    applyPlaybackSpeed(element);
    if (state === "error") element.load();
    setState("loading");
    void element.play().catch((error) => {
      if (error.name !== "AbortError") setState("error");
    });
  }

  return (
    <>
      <audio
        ref={player}
        src={"url" in audio ? audio.url : undefined}
        preload="none"
        playsInline
        onPlaying={() => setState("playing")}
        onPause={() => setState((s) => (s === "error" ? s : "idle"))}
        onError={() => setState("error")}
        onTimeUpdate={(event) => {
          const element = event.currentTarget;
          if ("end" in audio && element.currentTime >= audio.end) {
            element.pause();
            element.currentTime = 0;
          }
        }}
      />
      <button
        type="button"
        className={styles.listen}
        onClick={toggle}
        aria-label={
          active
            ? t("暂停试听", "Pause audio sample")
            : state === "error"
              ? t("试听失败，重新试听", "Audio sample failed, retry")
              : t("试听第一页", "Listen to page 1")
        }
      >
        {state === "loading" ? (
          <SpinnerGap className="spin" />
        ) : active ? (
          <Pause weight="fill" />
        ) : (
          <Headphones weight="bold" />
        )}
        {active
          ? t("暂停", "Pause")
          : state === "error"
            ? t("重试", "Retry")
            : t("试听", "Listen")}
      </button>
    </>
  );
}

export default function LibrarySpotlight({ picks }: { picks: LibraryPick[] }) {
  const { isEn, t } = useLocale();
  const count = picks.length;
  const hasLoop = count > 1;

  // When hasLoop is true, track slots are: [lastClone (0), pick0 (1), ..., pickN-1 (N), firstClone (N+1)].
  const [trackIndex, setTrackIndex] = useState(hasLoop ? 1 : 0);
  const [animateTrack, setAnimateTrack] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [audioActive, setAudioActive] = useState(false);
  const [pageHidden, setPageHidden] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const trackIndexRef = useRef(trackIndex);
  trackIndexRef.current = trackIndex;

  const snapTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    width: number;
    locked: "horizontal" | "vertical" | null;
    dx: number;
  } | null>(null);

  const activeIndex = hasLoop
    ? ((trackIndex - 1) % count + count) % count
    : 0;

  const slides = useMemo<CarouselSlide[]>(() => {
    if (count === 0) return [];
    if (!hasLoop) {
      return [{ key: picks[0].href, pick: picks[0], realIndex: 0, isClone: false }];
    }
    return [
      {
        key: `clone-head-${picks[count - 1].href}`,
        pick: picks[count - 1],
        realIndex: count - 1,
        isClone: true,
      },
      ...picks.map((pick, i) => ({
        key: pick.href,
        pick,
        realIndex: i,
        isClone: false,
      })),
      {
        key: `clone-tail-${picks[0].href}`,
        pick: picks[0],
        realIndex: 0,
        isClone: true,
      },
    ];
  }, [count, hasLoop, picks]);

  const clearSnapTimer = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const normalizeClonePosition = useCallback(() => {
    if (!hasLoop) return;
    const current = trackIndexRef.current;
    if (current === 0) {
      clearSnapTimer();
      setAnimateTrack(false);
      setTrackIndex(count);
    } else if (current === count + 1) {
      clearSnapTimer();
      setAnimateTrack(false);
      setTrackIndex(1);
    }
  }, [clearSnapTimer, count, hasLoop]);

  const scheduleCloneNormalize = useCallback(
    (nextTrackIndex: number) => {
      clearSnapTimer();
      if (!hasLoop) return;
      if (nextTrackIndex === 0 || nextTrackIndex === count + 1) {
        snapTimerRef.current = window.setTimeout(
          () => {
            normalizeClonePosition();
          },
          reducedMotion ? 16 : SLIDE_TRANSITION_MS + 40,
        );
      }
    },
    [clearSnapTimer, count, hasLoop, normalizeClonePosition, reducedMotion],
  );

  const stepBy = useCallback(
    (delta: 1 | -1) => {
      if (!hasLoop) return;
      clearSnapTimer();
      const current = trackIndexRef.current;
      // If a user taps quickly while sitting on a clone, jump silently to the real slot first.
      if (current === 0 || current === count + 1) {
        const normalized = current === 0 ? count : 1;
        const target = normalized + delta;
        setAnimateTrack(false);
        setTrackIndex(normalized);
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            setAnimateTrack(true);
            setTrackIndex(target);
            scheduleCloneNormalize(target);
          });
        });
        return;
      }
      const next = current + delta;
      setAnimateTrack(true);
      setTrackIndex(next);
      scheduleCloneNormalize(next);
    },
    [clearSnapTimer, count, hasLoop, scheduleCloneNormalize],
  );

  const goTo = useCallback(
    (realIndex: number) => {
      if (!hasLoop) return;
      clearSnapTimer();
      setAnimateTrack(true);
      setTrackIndex(realIndex + 1);
    },
    [clearSnapTimer, hasLoop],
  );

  useEffect(() => {
    return () => clearSnapTimer();
  }, [clearSnapTimer]);

  useEffect(() => {
    const syncVisibility = () => {
      setPageHidden(document.visibilityState === "hidden");
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (
      !hasLoop ||
      hovered ||
      isDragging ||
      audioActive ||
      pageHidden ||
      reducedMotion
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      stepBy(1);
    }, AUTOPLAY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [audioActive, hasLoop, hovered, isDragging, pageHidden, reducedMotion, stepBy]);

  if (count === 0) return null;

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!hasLoop) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(`.${styles.switcher}`)) return;

    // Normalize clone index immediately if starting a drag on a loop boundary.
    if (trackIndexRef.current === 0 || trackIndexRef.current === count + 1) {
      normalizeClonePosition();
    }
    clearSnapTimer();

    const width = sectionRef.current?.clientWidth || 360;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      width,
      locked: null,
      dx: 0,
    };
    suppressClickRef.current = false;
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    drag.dx = dx;

    if (!drag.locked) {
      if (Math.abs(dx) > SWIPE_INTENT_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy)) {
        drag.locked = "horizontal";
        setIsDragging(true);
        setAnimateTrack(false);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore pointer capture errors on synthetic events.
        }
      } else if (Math.abs(dy) > SWIPE_INTENT_THRESHOLD_PX && Math.abs(dy) >= Math.abs(dx)) {
        drag.locked = "vertical";
      }
    }

    if (drag.locked === "horizontal") {
      const clamped = Math.max(-drag.width, Math.min(drag.width, dx));
      setDragOffset(clamped);
    }
  };

  const finishDrag = (event: PointerEvent<HTMLElement>, canceled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const wasHorizontal = drag.locked === "horizontal";
    const dx = drag.dx;
    const width = drag.width;
    const elapsed = Math.max(1, performance.now() - drag.startTime);
    const velocity = Math.abs(dx) / elapsed;

    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release errors.
      }
    }

    setIsDragging(false);
    setDragOffset(0);

    if (wasHorizontal) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 280);

      const distanceThreshold = Math.min(64, width * 0.18);
      const shouldCommit =
        !canceled &&
        (Math.abs(dx) >= distanceThreshold ||
          (Math.abs(dx) >= SWIPE_FLICK_MIN_PX && velocity >= SWIPE_FLICK_VELOCITY));

      if (shouldCommit) {
        stepBy(dx < 0 ? 1 : -1);
      } else {
        setAnimateTrack(true);
      }
    }
  };

  const handleTrackTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "transform") {
      return;
    }
    normalizeClonePosition();
  };

  return (
    <section
      ref={sectionRef}
      className={`${styles.feature} ${isDragging ? styles.featureDragging : ""}`}
      data-slide={activeIndex}
      aria-label={t("今晚推荐", "Tonight's Pick")}
      onDragStart={(event) => event.preventDefault()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishDrag(event, false)}
      onPointerCancel={(event) => finishDrag(event, true)}
      onClickCapture={(event) => {
        if (suppressClickRef.current) {
          event.preventDefault();
          event.stopPropagation();
          suppressClickRef.current = false;
        }
      }}
    >
      <div
        className={`${styles.featureTrack} ${
          !animateTrack || isDragging ? styles.featureTrackInstant : ""
        }`}
        style={{
          transform: `translate3d(calc(${-trackIndex * 100}% + ${dragOffset}px), 0, 0)`,
        }}
        onTransitionEnd={handleTrackTransitionEnd}
      >
        {slides.map((slide) => {
          const { pick, realIndex, isClone } = slide;
          const isCurrentReal = !isClone && realIndex === activeIndex;
          const displayTitle = isEn ? (pick.enTitle ?? pick.title) : pick.title;
          const displayDescription = isEn
            ? (pick.enDescription ?? pick.description)
            : pick.description;
          const displaySeries = isEn ? (pick.enSeries ?? pick.series) : pick.series;
          const activeAudio = isEn
            ? pick.enAudio ?? (pick.enSample ? { text: pick.enSample } : undefined)
            : pick.audio;
          const pendingLabel = isEn
            ? `Opening "${displayTitle}"…`
            : `正在打开《${pick.title}》…`;

          return (
            <div
              key={slide.key}
              className={`${styles.featureSlide} ${
                isClone ? styles.featureSlideClone : ""
              }`}
              data-slide={realIndex}
              aria-hidden={!isCurrentReal || undefined}
            >
              <div className={styles.art}>
                <Image
                  src={pick.cover}
                  alt=""
                  fill
                  priority={!isClone}
                  loading="eager"
                  draggable={false}
                  sizes="(max-width: 680px) 100vw, (max-width: 1240px) 56vw, 660px"
                />
              </div>
              <svg
                className={styles.starlight}
                aria-hidden="true"
                viewBox="0 0 600 320"
                fill="currentColor"
              >
                <path
                  d="M337 14q7 46 53 53-46 7-53 53-7-46-53-53 46-7 53-53"
                  transform="translate(345 22) scale(.14)"
                />
                <path d="M507 188q2 11 9 11-7 2-9 11-2-9-9-11 7 0 9-11M308 44q1 6 5 6-4 1-5 6-1-5-5-6 4 0 5-6M41 203q1 6 5 6-4 1-5 6-1-5-5-6 4 0 5-6" />
                <path
                  d="M325 317c11-56 127-39 115-88-6-23-44 13-7 20 24 4 51-12 67-38"
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray="2 6"
                  strokeLinecap="round"
                  opacity=".53"
                />
                <circle cx="192" cy="31" r="1.8" />
                <circle cx="458" cy="67" r="2.4" />
                <circle cx="259" cy="295" r="1.6" />
                <circle cx="374" cy="192" r="2" />
              </svg>
              <div className={styles.featureCopy}>
                <div className={styles.eyebrow}>
                  <MoonStars weight="duotone" aria-hidden="true" />
                  {t("今晚推荐", "Tonight's Pick")}
                </div>
                <div aria-live={isCurrentReal ? "polite" : "off"} aria-atomic="true">
                  <h2>
                    <Link
                      href={pick.href}
                      remember
                      draggable={false}
                      tabIndex={isCurrentReal ? undefined : -1}
                      pendingLabel={pendingLabel}
                    >
                      {displayTitle}
                    </Link>
                  </h2>
                  <p className={styles.description}>{displayDescription}</p>
                  <p className={styles.meta}>
                    <span>{displaySeries}</span>
                    <i />
                    <span>{pick.age.min}–{pick.age.max} {t("岁", "yrs")}</span>
                    <i />
                    <span>{isEn ? `~${pick.minutes} min` : `约 ${pick.minutes} 分钟`}</span>
                  </p>
                </div>
                <div className={styles.actions}>
                  <Link
                    href={pick.href}
                    remember
                    preload={isCurrentReal}
                    draggable={false}
                    tabIndex={isCurrentReal ? undefined : -1}
                    pendingLabel={pendingLabel}
                  >
                    <BookOpenText weight="duotone" aria-hidden="true" />
                    {t("开始阅读", "Start Reading")}
                  </Link>
                  {activeAudio && isCurrentReal ? (
                    <Sample
                      key={`${pick.href}-${isEn ? "en" : "zh"}`}
                      audio={activeAudio}
                      onActiveChange={setAudioActive}
                    />
                  ) : activeAudio ? (
                    <span className={styles.listen} aria-hidden="true">
                      <Headphones weight="bold" />
                      {t("试听", "Listen")}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {hasLoop && (
        <div className={styles.switcher}>
          <button
            type="button"
            className={styles.navArrow}
            aria-label={t("上一本推荐", "Previous pick")}
            onClick={() => stepBy(-1)}
          >
            <CaretLeft weight="bold" />
          </button>
          <span
            className={styles.dots}
            role="group"
            aria-label={t("切换推荐绘本", "Choose featured story")}
          >
            {picks.map((item, i) => {
              const label = isEn
                ? `Show featured story ${i + 1}: ${item.enTitle ?? item.title}`
                : `查看第 ${i + 1} 本推荐：${item.title}`;
              return (
                <button
                  key={item.href}
                  type="button"
                  className={styles.dot}
                  data-active={i === activeIndex}
                  aria-label={label}
                  aria-current={i === activeIndex ? "true" : undefined}
                  onClick={() => goTo(i)}
                />
              );
            })}
          </span>
          <button
            type="button"
            className={styles.navArrow}
            aria-label={t("下一本推荐", "Next pick")}
            onClick={() => stepBy(1)}
          >
            <CaretRight weight="bold" />
          </button>
        </div>
      )}
    </section>
  );
}

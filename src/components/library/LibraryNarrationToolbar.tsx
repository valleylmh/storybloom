"use client";

import { PlaybackSettingsIcon, PlaybackSpeedPicker } from "@/components/library/PlaybackSpeed";
import { getPlaybackSpeed } from "@/lib/reader/playback-speed";
import { useLocale } from "@/components/i18n/LocaleProvider";

import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  BookOpenText,
  CaretDown,
  Check,
  DownloadSimple,
  MoonStars,
  Pause,
  Play,
  Repeat,
  RepeatOnce,
  Shuffle,
  SkipBack,
  SkipForward,
  SpinnerGap,
  Stop,
  Timer,
  X,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { useUserFamilyVoices } from "@/hooks/useUserFamilyVoices";
import type { ReaderMode } from "@/components/library/LibraryBookReader";
import type { LibraryAlbumSettings } from "@/components/library/LibraryAlbumReader";
import { paperThemes, type PaperTheme } from "@/lib/story-edition";
import {
  getBrowserNarrationSegments,
  pickBrowserVoice,
  type BrowserNarrationMode,
  type BrowserNarrationSegment,
} from "@/lib/browser-narration";
import {
  createPageNarration, AudioRequestTimeoutError,
  type PageAudio as CloudNarrationResult, type PageNarration,
} from "@/lib/reader/page-narration";
import {
  createInitialPlaybackState,
  playbackReducer,
  type PlaybackError,
  type PlaybackState,
} from "@/lib/reader/playback-machine";
import { BookAudioTransport, type BookAudio } from "@/lib/reader/book-audio-transport";
import {
  getBookAudioForMode,
  nextSeriesBook,
  type PlaybackOrderMode,
  type SeriesPlaylistItem,
} from "@/lib/reader/continuous-playback";
import { prefetchAnnouncementAudio } from "@/lib/reader/next-book-announcement";
import {
  seriesAudioPlayer,
  type SeriesFamilyVoiceConfig,
  type SeriesPlayerState,
} from "@/lib/reader/series-audio-player";
import {
  clearAudioElementHandlers,
  clearMediaSession,
  getSharedAudioElement,
  updateMediaSession,
} from "@/lib/reader/shared-audio-element";
import {
  SLEEP_TIMER_BOOKS_DONE_MESSAGE,
  SLEEP_TIMER_OPTIONS,
  SLEEP_TIMER_TRIGGERED_MESSAGE,
  sleepTimer,
  type SleepTimerPresetId,
  type SleepTimerState,
} from "@/lib/reader/sleep-timer";
import {
  formatLocalizedSleepTimerCompact,
  formatLocalizedSleepTimerStatus,
  getLocalizedSleepTimerOptionLabel,
} from "@/lib/i18n/locale";
import LibrarySleepTimer from "@/components/library/LibrarySleepTimer";
import type { StoryPage } from "@/types";

const NARRATION_OPTIONS: Array<{
  mode: BrowserNarrationMode;
  label: string;
}> = [
  { mode: "zh", label: "中文" },
  { mode: "en", label: "English" },
  { mode: "zh-en", label: "中英双语" },
];

const ALBUM_THEME_KEYS = Object.keys(paperThemes) as PaperTheme[];

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function providerLabel(model?: string) {
  if (model === "qwen-audio-3.0-tts-plus") return "百炼 TTS";
  if (model?.startsWith("mimo-")) return "MiMo TTS";
  if (model?.startsWith("gemini-")) return "备用 Gemini TTS";
  if (model === "edge-tts") return "备用 Edge TTS";
  return "云端 TTS";
}

function toPlaybackError(error: unknown): PlaybackError {
  if (error instanceof AudioRequestTimeoutError) {
    return {
      code: "audio_timeout",
      message: "播放准备超时，请检查网络后重试。",
      retryable: true,
    };
  }
  return {
    code: isAbortError(error) ? "audio_aborted" : "audio_failed",
    message:
      error instanceof Error && error.message
        ? error.message
        : "播放失败，点击重试。",
    retryable: !isAbortError(error),
  };
}

export default function LibraryNarrationToolbar({
  pages,
  autoStart = false,
  continuousPlayback = false,
  continuousActive = false,
  onContinuousPlaybackChange,
  chineseAudio,
  englishAudio,
  bilingualAudio,
  storyKey,
  personalized = false,
  contentId,
  bookTitle,
  bookHref,
  bookCover,
  seriesTitle,
  playlist = [],
  currentPageIndex,
  turnModeActive,
  compactControls = false,
  playlistControl,
  favoriteControl,
  readerMode = "turn",
  albumSettings,
  languageMode,
  autoAdvance,
  initialPositionMs = 0,
  resumeLabel,
  preferCloudTts = true,
  onPageIndexChange,
  onLanguageModeChange,
  onAutoAdvanceChange,
  onHighlightChange,
  onPlaybackStateChange,
  onRequestTurnMode,
  onReaderModeChange,
  onEnterBedtimeMode,
  onBookFinished,
  canSwitchPreviousBook = false,
  canSwitchFollowingBook = false,
  onSwitchAdjacentBook,
}: {
  autoStart?: boolean;
  continuousPlayback?: boolean;
  continuousActive?: boolean;
  onContinuousPlaybackChange?: (enabled: boolean) => void;
  pages: StoryPage[];
  chineseAudio?: BookAudio;
  englishAudio?: BookAudio;
  bilingualAudio?: BookAudio;
  storyKey: string;
  personalized?: boolean;
  contentId?: string;
  bookTitle?: string;
  bookHref?: string;
  bookCover?: string;
  seriesTitle?: string;
  playlist?: SeriesPlaylistItem[];
  currentPageIndex: number;
  turnModeActive: boolean;
  compactControls?: boolean;
  playlistControl?: ReactNode;
  favoriteControl?: ReactNode;
  readerMode?: ReaderMode;
  albumSettings?: LibraryAlbumSettings;
  languageMode: BrowserNarrationMode;
  autoAdvance: boolean;
  initialPositionMs?: number;
  resumeLabel?: string | null;
  preferCloudTts?: boolean;
  onPageIndexChange: (pageIndex: number) => void;
  onLanguageModeChange: (mode: BrowserNarrationMode) => void;
  onAutoAdvanceChange: (autoAdvance: boolean) => void;
  onHighlightChange: (mode: BrowserNarrationMode | null) => void;
  onPlaybackStateChange?: (state: PlaybackState) => void;
  onRequestTurnMode: () => void;
  onReaderModeChange?: (mode: ReaderMode) => void;
  onEnterBedtimeMode?: () => void;
  onBookFinished?: () => boolean;
  canSwitchPreviousBook?: boolean;
  canSwitchFollowingBook?: boolean;
  onSwitchAdjacentBook?: (delta: -1 | 1) => void;
}) {
  const { locale, t, isEn } = useLocale();
  const [sleepTimerState, setSleepTimerState] = useState<SleepTimerState>(() =>
    sleepTimer.getState(),
  );
  const [playbackOrderMode, setPlaybackOrderMode] = useState<PlaybackOrderMode>(
    () => seriesAudioPlayer.getState().playbackOrderMode,
  );
  useEffect(() => {
    setPlaybackOrderMode(seriesAudioPlayer.hydratePlaybackOrderMode());
    return seriesAudioPlayer.subscribe((snapshot) => {
      setPlaybackOrderMode(snapshot.playbackOrderMode);
    });
  }, []);
  const playbackOrderLabel =
    playbackOrderMode === "single"
      ? t("单本循环", "Repeat one")
      : playbackOrderMode === "shuffle"
        ? t("随机播放", "Shuffle")
        : t("列表循环", "Repeat all");
  const handleCyclePlaybackOrderMode = () => {
    seriesAudioPlayer.cyclePlaybackOrderMode();
  };
  const [mobileHeaderModeSlot, setMobileHeaderModeSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!compactControls || typeof window === "undefined") {
      setMobileHeaderModeSlot(null);
      return;
    }
    const media = window.matchMedia("(max-width: 680px)");
    const syncSlot = () => {
      setMobileHeaderModeSlot(
        media.matches ? document.getElementById("library-topbar-mode-slot") : null,
      );
    };
    syncSlot();
    media.addEventListener("change", syncSlot);
    return () => {
      media.removeEventListener("change", syncSlot);
      setMobileHeaderModeSlot(null);
    };
  }, [compactControls]);
  useEffect(() => {
    setSleepTimerState(sleepTimer.getState());
    return sleepTimer.subscribe(setSleepTimerState);
  }, []);
  const allowMultiBookTimer = playlist.length > 1;
  const sleepTimerActive = sleepTimerState.mode !== "off";
  const sleepTimerBadge = formatLocalizedSleepTimerCompact(sleepTimerState, locale);
  const sleepTimerStatusText = formatLocalizedSleepTimerStatus(sleepTimerState, locale);
  const sleepTimerOptions = SLEEP_TIMER_OPTIONS.filter(
    (option) => allowMultiBookTimer || !option.requiresMultiBook,
  );
  const handleSelectSleepTimer = (presetId: SleepTimerPresetId) => {
    sleepTimer.setPreset(presetId);
  };
  const [state, dispatch] = useReducer(
    playbackReducer,
    createInitialPlaybackState({
      pageIndex: currentPageIndex,
      languageMode,
      autoAdvance,
      positionMs: initialPositionMs,
    }),
  );
  const albumPlayback = useRef(albumSettings?.playback);
  albumPlayback.current = albumSettings?.playback;
  const stateRef = useRef(state);
  stateRef.current = state;
  const currentPageIndexRef = useRef(currentPageIndex);
  currentPageIndexRef.current = currentPageIndex;
  const runRef = useRef(0);
  const autoStartedRef = useRef(false);
  const restartBookPendingRef = useRef(false);
  const bookTransportRef = useRef<BookAudioTransport | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const browserCancelRef = useRef<(() => void) | null>(null);
  const browserHighlightRef = useRef<BrowserNarrationMode | null>(null);
  const pausedBrowserHighlightRef = useRef<BrowserNarrationMode | null>(null);
  const sessionAbortRef = useRef<AbortController | null>(null);
  const previousPageIndexRef = useRef(currentPageIndex);
  const pendingSeriesPageRef = useRef<number | null>(null);
  const previousLanguageModeRef = useRef(languageMode);
  const languageRestartRef = useRef(false);
  const initialPositionConsumedRef = useRef(false);
  const lastPositionSecondRef = useRef(-1);
  const lastSeriesPhaseRef = useRef<string | null>(null);
  const lastSeriesPositionSecondRef = useRef(-1);
  const lastSeriesPageRef = useRef(-1);
  const attachedToSeriesRef = useRef(false);
  const handoffUnsubRef = useRef<(() => void) | null>(null);
  const { session } = useAuth();
  const { readyVoices } = useUserFamilyVoices(preferCloudTts);
  const [selectedFamilyVoiceId, setSelectedFamilyVoiceId] = useState<string>(
    () => seriesAudioPlayer.getState().familyCharacterId ?? "",
  );
  const [familyVoiceFailed, setFamilyVoiceFailed] = useState<boolean>(
    () => seriesAudioPlayer.getState().familyVoiceFailed,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [miniCollapsed, setMiniCollapsed] = useState(false);
  const settingsTitleId = useId();

  useEffect(() => {
    if (!settingsOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSettingsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [settingsOpen]);
  const activeFamilyVoiceConfig = useMemo<SeriesFamilyVoiceConfig | null>(() => {
    if (!selectedFamilyVoiceId || !session?.access_token) return null;
    const match = readyVoices.find(
      (item) => item.characterId === selectedFamilyVoiceId,
    );
    if (!match) return null;
    return {
      familyCharacterId: match.characterId,
      familyVoiceRevision: match.revision,
      accessToken: session.access_token,
      label: `${match.displayName}的声音`,
    };
  }, [readyVoices, selectedFamilyVoiceId, session?.access_token]);
  const activeFamilyVoiceRef = useRef<SeriesFamilyVoiceConfig | null>(
    activeFamilyVoiceConfig,
  );
  activeFamilyVoiceRef.current = activeFamilyVoiceConfig;

  const currentWholeBookAudio = getBookAudioForMode(
    { chineseAudio, englishAudio, bilingualAudio },
    languageMode,
  );

  const usesSeriesPlayer = Boolean(
    preferCloudTts &&
      contentId &&
      (currentWholeBookAudio || bookHref),
  );

  const getAudioElement = useCallback(() => {
    return getSharedAudioElement() ?? audioRef.current;
  }, []);

  const setHighlight = useCallback(
    (highlight: BrowserNarrationMode | null) => {
      browserHighlightRef.current = highlight;
      dispatch({ type: "HIGHLIGHT_CHANGED", highlight });
      onHighlightChange(highlight);
    },
    [onHighlightChange],
  );

  const clearMedia = useCallback(
    (removeSource = false) => {
      bookTransportRef.current?.destroy();
      bookTransportRef.current = null;
      browserCancelRef.current?.();
      browserCancelRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      const audio = getAudioElement();
      if (!audio) return;
      clearAudioElementHandlers(audio);
      audio.pause();
      if (removeSource) {
        audio.removeAttribute("src");
        audio.load();
      }
    },
    [getAudioElement],
  );

  const cancelCurrentSession = useCallback(
    (stopSeries = true) => {
      runRef.current += 1;
      sessionAbortRef.current?.abort();
      sessionAbortRef.current = null;
      handoffUnsubRef.current?.();
      handoffUnsubRef.current = null;
      if (stopSeries && contentId && seriesAudioPlayer.ownsBook(contentId)) {
        seriesAudioPlayer.stop();
        lastSeriesPhaseRef.current = null;
        lastSeriesPositionSecondRef.current = -1;
        lastSeriesPageRef.current = -1;
      } else if (!seriesAudioPlayer.isActive()) {
        clearMedia(false);
        clearMediaSession();
      }
      setHighlight(null);
      pausedBrowserHighlightRef.current = null;
      lastPositionSecondRef.current = -1;
    },
    [clearMedia, contentId, setHighlight],
  );

  const pageNarration = useCallback((mode: BrowserNarrationMode, signal: AbortSignal) =>
    createPageNarration({
      storyId: personalized && contentId ? contentId : storyKey,
      pages, mode, signal, library: !personalized, voice: activeFamilyVoiceRef.current,
    }), [contentId, pages, personalized, storyKey]);

  const speakSegment = useCallback((segment: BrowserNarrationSegment) => {
    return new Promise<void>((resolve, reject) => {
      if (
        !("speechSynthesis" in window) ||
        !("SpeechSynthesisUtterance" in window)
      ) {
        reject(new Error("当前浏览器不支持本机语音朗读。"));
        return;
      }

      const utterance = new SpeechSynthesisUtterance(segment.text);
      utterance.lang = segment.lang;
      utterance.rate = (segment.lang === "zh-CN" ? 0.88 : 0.92) * getPlaybackSpeed();
      utterance.pitch = 1;
      utterance.voice = pickBrowserVoice(
        window.speechSynthesis.getVoices(),
        segment.lang,
      );

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (browserCancelRef.current === finish) {
          browserCancelRef.current = null;
        }
        resolve();
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        if (browserCancelRef.current === finish) {
          browserCancelRef.current = null;
        }
        reject(new Error("本机语音朗读失败，请检查浏览器语音设置。"));
      };

      browserCancelRef.current = finish;
      utterance.onend = finish;
      utterance.onerror = (event) => {
        if (event.error === "canceled" || event.error === "interrupted") {
          finish();
          return;
        }
        fail();
      };
      window.speechSynthesis.speak(utterance);
    });
  }, []);

  const finishPage = useCallback(
    (runId: number, pageIndex: number) => {
      if (runRef.current !== runId) return;
      setHighlight(null);
      if (stateRef.current.autoAdvance && pageIndex < pages.length - 1) {
        const nextPageIndex = pageIndex + 1;
        dispatch({ type: "PAGE_ENDED", nextPageIndex });
        onPageIndexChange(nextPageIndex);
        return;
      }
      if (pageIndex === pages.length - 1) {
        if (sleepTimer.consumeBookCompleted()) {
          clearMediaSession();
          dispatch({
            type: "BOOK_ENDED",
            message: SLEEP_TIMER_BOOKS_DONE_MESSAGE,
          });
          return;
        }
        const handedOff = onBookFinished?.() ?? false;
        if (!handedOff) {
          clearMediaSession();
        }
        dispatch({ type: "BOOK_ENDED" });
        return;
      }
      clearMediaSession();
      dispatch({
        type: "PAGE_ENDED",
        message: "当前页已播放完毕；自动翻页已关闭。",
      });
    },
    [onBookFinished, onPageIndexChange, pages.length, setHighlight],
  );

  const failPlayback = useCallback(
    (error: unknown) => {
      cancelCurrentSession();
      const playbackError = toPlaybackError(error);
      if (playbackError.code === "audio_aborted") return;
      dispatch({ type: "FAILED", error: playbackError });
    },
    [cancelCurrentSession],
  );

  const playBrowserFallback = useCallback(
    async (
      runId: number,
      pageIndex: number,
      mode: BrowserNarrationMode,
      segments: BrowserNarrationSegment[],
      reason: string,
      cloudAttempted = true,
    ) => {
      if (runRef.current !== runId) return;
      dispatch({
        type: "PLAY_STARTED",
        source: "browser",
        message: cloudAttempted
          ? `${reason}，已切换本机系统语音。`
          : "本机系统语音 · 不调用付费 TTS。",
      });
      for (const segment of segments) {
        if (runRef.current !== runId) return;
        setHighlight(segment.lang === "zh-CN" ? "zh" : "en");
        await speakSegment(segment);
      }
      if (runRef.current === runId) {
        finishPage(runId, pageIndex);
      }
    },
    [finishPage, setHighlight, speakSegment],
  );

  const playResolvedCloudPageRef = useRef<
    (
      runId: number,
      targetPageIndex: number,
      mode: BrowserNarrationMode,
      result: CloudNarrationResult,
      resumeFromMs: number,
      narration: PageNarration,
      signal: AbortSignal,
    ) => void
  >(() => undefined);

  const playResolvedCloudPage = useCallback(
    (
      runId: number,
      targetPageIndex: number,
      mode: BrowserNarrationMode,
      result: CloudNarrationResult,
      resumeFromMs: number,
      narration: PageNarration,
      signal: AbortSignal,
    ) => {
      if (runRef.current !== runId) return;
      const audio = getAudioElement();
      if (!audio) {
        failPlayback(new Error("浏览器音频播放器未准备好。"));
        return;
      }

      const label = providerLabel(result.model);
      lastPositionSecondRef.current = -1;
      clearAudioElementHandlers(audio);
      audio.src = result.audioUrl;
      audio.preload = "auto";
      audio.onloadedmetadata = () => {
        if (runRef.current !== runId) return;
        const durationMs = Number.isFinite(audio.duration)
          ? audio.duration * 1000
          : 0;
        if (
          resumeFromMs > 0 &&
          Number.isFinite(audio.duration) &&
          resumeFromMs < durationMs - 500
        ) {
          audio.currentTime = resumeFromMs / 1000;
        }
        dispatch({
          type: "POSITION_CHANGED",
          positionMs: audio.currentTime * 1000,
          durationMs,
        });
      };
      audio.ontimeupdate = () => {
        if (runRef.current !== runId) return;
        sleepTimer.syncClock();
        if (runRef.current !== runId || stateRef.current.status === "paused") return;
        const positionSecond = Math.floor(audio.currentTime);
        if (positionSecond === lastPositionSecondRef.current) return;
        lastPositionSecondRef.current = positionSecond;
        dispatch({
          type: "POSITION_CHANGED",
          positionMs: audio.currentTime * 1000,
          durationMs: Number.isFinite(audio.duration)
            ? audio.duration * 1000
            : 0,
        });
      };
      audio.onplay = () => {
        if (runRef.current !== runId) return;
        if (stateRef.current.autoAdvance) narration.ahead(targetPageIndex);
        dispatch({
          type: "PLAY_STARTED",
          source: "cloud",
          message: `第 ${targetPageIndex + 1} 页 · ${label}${
            result.cached ? " · 已复用音频" : ""
          }`,
        });
        setHighlight(mode);
        if (bookTitle) {
          updateMediaSession({
            title: bookTitle,
            artist: seriesTitle || "StoryBloom 绘本馆",
            album: "StoryBloom 绘本馆",
            cover: bookCover,
            playbackState: "playing",
            handlers: {
              play: () => {
                void audio.play().catch(() => undefined);
              },
              pause: () => audio.pause(),
              stop: () => {
                cancelCurrentSession();
                dispatch({ type: "STOPPED" });
              },
            },
          });
        }
      };
      audio.onpause = () => {
        if (
          runRef.current === runId &&
          !audio.ended &&
          stateRef.current.status === "playing"
        ) {
          dispatch({
            type: "PAUSED",
            positionMs: audio.currentTime * 1000,
          });
          setHighlight(null);
          if (bookTitle) {
            updateMediaSession({
              title: bookTitle,
              artist: seriesTitle || "StoryBloom 绘本馆",
              album: "StoryBloom 绘本馆",
              cover: bookCover,
              playbackState: "paused",
            });
          }
        }
      };
      audio.onended = () => {
        if (runRef.current !== runId) return;
        if (stateRef.current.autoAdvance && targetPageIndex < pages.length - 1) {
          const nextPageIndex = targetPageIndex + 1;
          const continueWith = (next: CloudNarrationResult) => {
            if (runRef.current !== runId) return;
            previousPageIndexRef.current = nextPageIndex;
            dispatch({ type: "PAGE_ENDED", nextPageIndex });
            onPageIndexChange(nextPageIndex);
            const play = () => {
              if (!signal.aborted && runRef.current === runId) {
                playResolvedCloudPageRef.current(runId, nextPageIndex, mode, next, 0, narration, signal);
              }
            };
            const turn = albumPlayback.current?.wait(nextPageIndex + 1, signal);
            if (!turn) play();
            else void turn.then(ok => {
              if (ok) play();
              else if (!signal.aborted && runRef.current === runId) {
                cancelCurrentSession();
                dispatch({ type: "STOPPED" });
              }
            });
          };
          // Chain synchronously when ready, or join a still-running prefetch.
          const next = narration.ready(nextPageIndex);
          if (next) continueWith(next);
          else {
            dispatch({ type: "PLAY_REQUESTED", message: `正在准备第 ${nextPageIndex + 1} 页…` });
            void narration.request(nextPageIndex).then(continueWith, error => {
              if (runRef.current === runId) failPlayback(error);
            });
          }
          return;
        }
        finishPage(runId, targetPageIndex);
      };
      audio.onerror = () => {
        if (runRef.current !== runId) return;
        audio.onerror = null;
        audio.pause();
        narration.invalidate(targetPageIndex);
        failPlayback(new Error("音频加载失败，请重试。"));
      };
      audio.load();

      if (continuousActive && contentId && playlist.length > 0 && preferCloudTts) {
        const upcoming = nextSeriesBook(playlist, contentId);
        if (upcoming) {
          void prefetchAnnouncementAudio(upcoming, mode, { signal });
        }
      }

      void audio.play().catch(() => {
        if (runRef.current !== runId) return;
        dispatch({
          type: "AUTOPLAY_BLOCKED",
          source: "cloud",
          message: `第 ${targetPageIndex + 1} 页 · ${label} 已准备好，请再次点击继续播放。`,
        });
        setHighlight(null);
      });
    },
    [
      bookCover,
      bookTitle,
      cancelCurrentSession,
      contentId,
      continuousActive,
      failPlayback,
      finishPage,
      getAudioElement,
      onPageIndexChange,
      pages.length,
      playlist,
      preferCloudTts,
      seriesTitle,
      setHighlight,
    ],
  );
  playResolvedCloudPageRef.current = playResolvedCloudPage;

  const startPagePlayback = useCallback(
    async (resumeFromMs = 0) => {
      sleepTimer.clearTriggeredNotice();
      const pageIndex = currentPageIndex;
      const mode = languageMode;
      const page = pages[pageIndex];
      const segments = page ? getBrowserNarrationSegments([page], mode) : [];
      if (!segments.length) {
        failPlayback(new Error("当前页面在这个语言模式下没有可朗读文本。"));
        return;
      }

      if (usesSeriesPlayer && contentId) {
        runRef.current += 1;
        sessionAbortRef.current?.abort();
        sessionAbortRef.current = null;
        handoffUnsubRef.current?.();
        handoffUnsubRef.current = null;
        browserCancelRef.current?.();
        browserCancelRef.current = null;
        lastSeriesPhaseRef.current = null;
        lastSeriesPositionSecondRef.current = -1;
        lastSeriesPageRef.current = -1;
        const currentBook: SeriesPlaylistItem =
          playlist.find((item) => item.id === contentId) ?? {
            id: contentId,
            title: bookTitle || storyKey,
            href: bookHref || "",
            cover: bookCover,
            chineseAudio,
            englishAudio,
            bilingualAudio,
            pages,
            storyKey,
          };
        const voiceConfig = activeFamilyVoiceRef.current;
        const wholeBookAudio = getBookAudioForMode(
          { chineseAudio, englishAudio, bilingualAudio },
          mode,
        );
        if (wholeBookAudio && !voiceConfig) {
          const bookWithAudio: SeriesPlaylistItem = {
            ...currentBook,
            ...(chineseAudio && !currentBook.chineseAudio ? { chineseAudio } : {}),
            ...(englishAudio && !currentBook.englishAudio ? { englishAudio } : {}),
            ...(bilingualAudio && !currentBook.bilingualAudio
              ? { bilingualAudio }
              : {}),
          };
          seriesAudioPlayer.startBook({
            book: bookWithAudio,
            playlist,
            seriesTitle,
            mode,
            pageIndex,
            resumeFromMs,
            autoAdvance: stateRef.current.autoAdvance,
            continuousPlayback: continuousActive,
            preferCloudTts,
            onBookFinished,
          });
          return;
        }
        seriesAudioPlayer.startPerPageBook({
          book: currentBook,
          pages,
          storyKey,
          mode,
          playlist,
          seriesTitle,
          pageIndex,
          resumeFromMs,
          autoAdvance: stateRef.current.autoAdvance,
          continuousPlayback: continuousActive,
          preferCloudTts,
          voiceConfig,
          onBookFinished,
        });
        return;
      }

      if (seriesAudioPlayer.isActive()) {
        seriesAudioPlayer.stop();
      }
      cancelCurrentSession();
      const controller = new AbortController();
      sessionAbortRef.current = controller;
      const runId = runRef.current + 1;
      runRef.current = runId;
      dispatch({
        type: "PLAY_REQUESTED",
        message: `正在准备第 ${pageIndex + 1} 页…`,
      });

      const fallbackWholeBookAudio = getBookAudioForMode(
        { chineseAudio, englishAudio, bilingualAudio },
        mode,
      );
      if (preferCloudTts && fallbackWholeBookAudio && !activeFamilyVoiceRef.current) {
        const audio = getAudioElement();
        if (!audio) { failPlayback(new Error("浏览器音频播放器未准备好。")); return; }
        const readyLabel =
          mode === "en"
            ? "英文连续朗读 · 已准备好"
            : mode === "zh-en"
              ? "中英双语连续朗读 · 已准备好"
              : "中文连续朗读 · 已准备好";
        const errorLabel =
          mode === "en"
            ? "英文音频加载失败，请检查网络后重试。"
            : mode === "zh-en"
              ? "中英双语音频加载失败，请检查网络后重试。"
              : "中文音频加载失败，请检查网络后重试。";
        bookTransportRef.current = new BookAudioTransport(audio, fallbackWholeBookAudio, pageIndex, resumeFromMs, {
          autoAdvance: () => stateRef.current.autoAdvance,
          position: (index, positionMs, durationMs) => {
            if (runRef.current !== runId) return;
            dispatch({ type: "TIMELINE_POSITION", pageIndex: index, positionMs, durationMs });
            if (previousPageIndexRef.current !== index) onPageIndexChange(index);
          },
          playing: () => {
            if (runRef.current !== runId) return;
            dispatch({ type: "PLAY_STARTED", source: "cloud", message: readyLabel });
            setHighlight(mode);
          },
          paused: positionMs => {
            if (runRef.current !== runId) return;
            dispatch({ type: "PAUSED", positionMs }); setHighlight(null);
          },
          ended: index => finishPage(runId, index),
          error: () => { if (runRef.current === runId) failPlayback(new Error(errorLabel)); },
        });
        try { await audio.play(); }
        catch {
          if (runRef.current === runId) {
            dispatch({ type: "AUTOPLAY_BLOCKED", source: "cloud", message: "音频已准备好，请点击继续播放。" });
            setHighlight(null);
          }
        }
        return;
      }

      if (!preferCloudTts) {
        try {
          await playBrowserFallback(
            runId,
            pageIndex,
            mode,
            segments,
            "本机系统语音",
            false,
          );
        } catch (error) {
          if (runRef.current === runId) failPlayback(error);
        }
        return;
      }

      const narration = pageNarration(mode, controller.signal);
      try {
        const result = narration.ready(pageIndex) ?? await narration.request(pageIndex);
        if (runRef.current !== runId) return;
        playResolvedCloudPage(runId, pageIndex, mode, result, resumeFromMs, narration, controller.signal);
      } catch (error) {
        if (runRef.current !== runId || isAbortError(error)) return;
        const reason =
          error instanceof AudioRequestTimeoutError
            ? "云端朗读准备超时"
            : "云端朗读暂不可用";
        failPlayback(new Error(`${reason}，请重试。`));
      }
    },
    [
      bilingualAudio,
      bookCover,
      bookHref,
      bookTitle,
      cancelCurrentSession,
      chineseAudio,
      contentId,
      continuousActive,
      currentPageIndex,
      englishAudio,
      failPlayback,
      finishPage,
      getAudioElement,
      languageMode,
      onBookFinished,
      onPageIndexChange,
      pages,
      playBrowserFallback,
      playResolvedCloudPage,
      playlist,
      preferCloudTts,
      pageNarration,
      seriesTitle,
      setHighlight,
      storyKey,
      usesSeriesPlayer,
    ],
  );

  const pausePlayback = useCallback(() => {
    if (usesSeriesPlayer && contentId && seriesAudioPlayer.getActiveStateForBook(contentId)) {
      seriesAudioPlayer.pause();
      return;
    }
    const current = stateRef.current;
    if (current.status !== "playing") return;
    if (current.source === "cloud") {
      const audio = getAudioElement();
      if (!audio) return;
      audio.pause();
      return;
    }
    if (current.source === "browser" && "speechSynthesis" in window) {
      pausedBrowserHighlightRef.current = browserHighlightRef.current;
      window.speechSynthesis.pause();
      dispatch({ type: "PAUSED" });
      setHighlight(null);
    }
  }, [contentId, getAudioElement, setHighlight, usesSeriesPlayer]);

  const resumePlayback = useCallback(async () => {
    sleepTimer.clearTriggeredNotice();
    if (usesSeriesPlayer && contentId) {
      const activeSeries = seriesAudioPlayer.getActiveStateForBook(contentId);
      if (
        activeSeries &&
        activeSeries.languageMode === languageMode &&
        activeSeries.pageIndex === currentPageIndex &&
        !activeFamilyVoiceRef.current
      ) {
        const resumed = await seriesAudioPlayer.resume();
        if (resumed) return;
      }
      await startPagePlayback(stateRef.current.positionMs);
      return;
    }
    const current = stateRef.current;
    if (current.status !== "paused") return;
    if (current.source === "cloud") {
      const audio = getAudioElement();
      if (!audio?.src) {
        await startPagePlayback(0);
        return;
      }
      try {
        await audio.play();
      } catch {
        dispatch({
          type: "FAILED",
          error: {
            code: "autoplay_blocked",
            message: "浏览器阻止了音频播放，请再次点击重试。",
            retryable: true,
          },
        });
      }
      return;
    }
    if (current.source === "browser" && "speechSynthesis" in window) {
      window.speechSynthesis.resume();
      dispatch({ type: "RESUMED" });
      setHighlight(pausedBrowserHighlightRef.current || languageMode);
      pausedBrowserHighlightRef.current = null;
      return;
    }
    await startPagePlayback(0);
  }, [contentId, currentPageIndex, getAudioElement, languageMode, setHighlight, startPagePlayback, usesSeriesPlayer]);

  const stopPlayback = useCallback(() => {
    sleepTimer.clear();
    cancelCurrentSession();
    dispatch({ type: "STOPPED" });
  }, [cancelCurrentSession]);

  const replayCurrentPage = useCallback(() => {
    initialPositionConsumedRef.current = true;
    void startPagePlayback(0);
  }, [startPagePlayback]);

  const restartBook = useCallback(() => {
    sleepTimer.clearTriggeredNotice();
    initialPositionConsumedRef.current = true;
    onRequestTurnMode();
    if (usesSeriesPlayer && contentId) {
      const activeSeries = seriesAudioPlayer.getActiveStateForBook(contentId);
      if (
        activeSeries &&
        activeSeries.languageMode === languageMode &&
        !activeFamilyVoiceRef.current
      ) {
        pendingSeriesPageRef.current = 0;
        onPageIndexChange(0);
        if (seriesAudioPlayer.replayCurrentBook(0, 0)) {
          return;
        }
      }
    }
    cancelCurrentSession();
    if (currentPageIndex === 0 && turnModeActive) {
      dispatch({ type: "PAGE_SELECTED", pageIndex: 0, continuePlayback: true });
      void startPagePlayback(0);
      return;
    }
    restartBookPendingRef.current = true;
    dispatch({ type: "PAGE_SELECTED", pageIndex: 0, continuePlayback: false });
    onPageIndexChange(0);
  }, [
    cancelCurrentSession,
    contentId,
    currentPageIndex,
    languageMode,
    onPageIndexChange,
    onRequestTurnMode,
    startPagePlayback,
    turnModeActive,
    usesSeriesPlayer,
  ]);

  const handlePrimaryAction = useCallback(() => {
    if (!turnModeActive) onRequestTurnMode();
    // The shared player can already be running before the reader's first effects settle.
    const live = usesSeriesPlayer && contentId
      ? seriesAudioPlayer.getActiveStateForBook(contentId)
      : null;
    const status = live?.phase === "playing" || live?.phase === "paused" || live?.phase === "loading"
      ? live.phase
      : stateRef.current.status;
    switch (status) {
      case "loading":
        return;
      case "playing":
        pausePlayback();
        return;
      case "paused":
        void resumePlayback();
        return;
      case "ended":
        restartBook();
        return;
      case "error":
        replayCurrentPage();
        return;
      case "idle":
      default: {
        const position = initialPositionConsumedRef.current
          ? 0
          : initialPositionMs;
        initialPositionConsumedRef.current = true;
        void startPagePlayback(position);
      }
    }
  }, [
    contentId,
    initialPositionMs,
    onRequestTurnMode,
    pausePlayback,
    replayCurrentPage,
    restartBook,
    resumePlayback,
    startPagePlayback,
    turnModeActive,
    usesSeriesPlayer,
  ]);

  const handleLanguageModeChange = useCallback(
    (nextMode: BrowserNarrationMode) => {
      if (nextMode === languageMode) return;
      languageRestartRef.current =
        stateRef.current.status === "loading" ||
        stateRef.current.status === "playing" ||
        stateRef.current.status === "paused";
      cancelCurrentSession();
      onLanguageModeChange(nextMode);
    }, [cancelCurrentSession, languageMode, onLanguageModeChange],
  );

  const applySeriesSnapshot = useCallback(
    (snapshot: SeriesPlayerState) => {
      if (!contentId) return;
      if (snapshot.phase === "idle") {
        if (attachedToSeriesRef.current) {
          attachedToSeriesRef.current = false;
          lastSeriesPhaseRef.current = null;
          lastSeriesPositionSecondRef.current = -1;
          lastSeriesPageRef.current = -1;
          dispatch({ type: "STOPPED" });
          setHighlight(null);
        }
        return;
      }
      if (snapshot.bookId !== contentId || snapshot.handoffOnly) {
        return;
      }
      attachedToSeriesRef.current = true;
      if (snapshot.pageIndex !== lastSeriesPageRef.current) {
        lastSeriesPageRef.current = snapshot.pageIndex;
        if (snapshot.pageIndex !== currentPageIndexRef.current) {
          pendingSeriesPageRef.current = snapshot.pageIndex;
          onPageIndexChange(snapshot.pageIndex);
        } else {
          pendingSeriesPageRef.current = null;
          previousPageIndexRef.current = snapshot.pageIndex;
        }
      }
      const posSecond = Math.floor(snapshot.positionMs / 1000);
      if (
        posSecond !== lastSeriesPositionSecondRef.current ||
        stateRef.current.pageIndex !== snapshot.pageIndex ||
        stateRef.current.durationMs !== snapshot.durationMs
      ) {
        lastSeriesPositionSecondRef.current = posSecond;
        dispatch({
          type: "TIMELINE_POSITION",
          pageIndex: snapshot.pageIndex,
          positionMs: snapshot.positionMs,
          durationMs: snapshot.durationMs,
        });
      }
      const phaseKey = `${snapshot.phase}:${snapshot.message ?? ""}:${snapshot.error?.message ?? ""}`;
      if (phaseKey === lastSeriesPhaseRef.current) return;
      lastSeriesPhaseRef.current = phaseKey;

      switch (snapshot.phase) {
        case "loading":
          dispatch({
            type: "PLAY_REQUESTED",
            message: snapshot.message ?? `正在准备第 ${snapshot.pageIndex + 1} 页…`,
          });
          setHighlight(null);
          break;
        case "playing":
          dispatch({
            type: "PLAY_STARTED",
            source: "cloud",
            message: snapshot.message ?? "中文连续朗读 · 已准备好",
          });
          setHighlight(snapshot.languageMode);
          break;
        case "paused":
          if (snapshot.message?.includes("请点击继续播放")) {
            dispatch({
              type: "AUTOPLAY_BLOCKED",
              source: "cloud",
              message: snapshot.message,
            });
          } else {
            dispatch({
              type: "PAUSED",
              positionMs: snapshot.positionMs,
              message: snapshot.message ?? undefined,
            });
          }
          setHighlight(null);
          break;
        case "announcing":
          dispatch({
            type: "BOOK_ENDED",
            message: snapshot.message ?? "即将播放下一本故事",
          });
          setHighlight(null);
          break;
        case "ended":
          if (snapshot.pageIndex === pages.length - 1) {
            dispatch({
              type: "BOOK_ENDED",
              message: snapshot.message ?? "整本绘本已播放完毕",
            });
          } else {
            dispatch({
              type: "PAGE_ENDED",
              message: snapshot.message ?? "当前页已播放完毕；自动翻页已关闭。",
            });
          }
          setHighlight(null);
          break;
        case "error":
          setFamilyVoiceFailed(snapshot.familyVoiceFailed);
          dispatch({
            type: "FAILED",
            error: snapshot.error ?? {
              code: "audio_failed",
              message: "播放失败，点击重试。",
              retryable: true,
            },
          });
          setHighlight(null);
          break;
        default:
          setFamilyVoiceFailed(false);
          dispatch({ type: "STOPPED" });
          setHighlight(null);
          break;
      }
      if (snapshot.phase !== "error") {
        setFamilyVoiceFailed(false);
      }
      if (snapshot.familyCharacterId !== undefined) {
        setSelectedFamilyVoiceId((prev) =>
          snapshot.familyCharacterId !== null && prev !== snapshot.familyCharacterId
            ? snapshot.familyCharacterId
            : prev,
        );
      }
    },
    [contentId, onPageIndexChange, pages.length, setHighlight],
  );

  useEffect(() => {
    if (!usesSeriesPlayer || !contentId) return;
    const active = seriesAudioPlayer.getActiveStateForBook(contentId);
    if (active) {
      initialPositionConsumedRef.current = true;
      autoStartedRef.current = true;
      applySeriesSnapshot(active);
    }
    return seriesAudioPlayer.subscribe((snapshot) => {
      applySeriesSnapshot(snapshot);
    });
  }, [applySeriesSnapshot, contentId, usesSeriesPlayer]);

  useEffect(() => {
    if (!contentId) return;
    seriesAudioPlayer.syncSettings(contentId, {
      continuousPlayback: continuousActive,
      autoAdvance,
      playlist,
      seriesTitle,
      preferCloudTts,
      voiceConfig: activeFamilyVoiceConfig,
      onPerPageBookFinished: onBookFinished,
    });
  }, [activeFamilyVoiceConfig, autoAdvance, contentId, continuousActive, onBookFinished, playlist, preferCloudTts, seriesTitle]);

  const handleFamilyVoiceChange = useCallback(
    (nextCharacterId: string) => {
      setSelectedFamilyVoiceId(nextCharacterId);
      setFamilyVoiceFailed(false);
      const nextMatch = readyVoices.find((item) => item.characterId === nextCharacterId);
      activeFamilyVoiceRef.current =
        nextMatch && session?.access_token
          ? {
              familyCharacterId: nextMatch.characterId,
              familyVoiceRevision: nextMatch.revision,
              accessToken: session.access_token,
              label: `${nextMatch.displayName}的声音`,
            }
          : null;
      const status = stateRef.current.status;
      if (status === "playing" || status === "loading") {
        void startPagePlayback(0);
      }
    },
    [readyVoices, session?.access_token, startPagePlayback],
  );

  const handleFallbackToStandardVoice = useCallback(() => {
    setSelectedFamilyVoiceId("");
    setFamilyVoiceFailed(false);
    activeFamilyVoiceRef.current = null;
    if (usesSeriesPlayer && contentId && seriesAudioPlayer.ownsBook(contentId)) {
      if (seriesAudioPlayer.clearFamilyVoiceAndRetry()) return;
    }
    void startPagePlayback(0);
  }, [contentId, startPagePlayback, usesSeriesPlayer]);

  useEffect(() => {
    return sleepTimer.onDurationExpired(() => {
      if (usesSeriesPlayer && contentId && seriesAudioPlayer.ownsBook(contentId)) {
        return;
      }
      const current = stateRef.current;
      if (current.status !== "playing" && current.status !== "loading") {
        return;
      }
      if (current.source === "cloud") {
        const audio = getAudioElement();
        if (audio) {
          audio.pause();
          dispatch({
            type: "PAUSED",
            positionMs: Number.isFinite(audio.currentTime)
              ? audio.currentTime * 1000
              : current.positionMs,
            message: SLEEP_TIMER_TRIGGERED_MESSAGE,
          });
        } else {
          dispatch({ type: "PAUSED", message: SLEEP_TIMER_TRIGGERED_MESSAGE });
        }
        setHighlight(null);
        return;
      }
      if (current.source === "browser" && typeof window !== "undefined" && "speechSynthesis" in window) {
        pausedBrowserHighlightRef.current = browserHighlightRef.current;
        window.speechSynthesis.pause();
        dispatch({ type: "PAUSED", message: SLEEP_TIMER_TRIGGERED_MESSAGE });
        setHighlight(null);
        return;
      }
      cancelCurrentSession(false);
      dispatch({ type: "PAUSED", message: SLEEP_TIMER_TRIGGERED_MESSAGE });
    });
  }, [cancelCurrentSession, contentId, getAudioElement, setHighlight, usesSeriesPlayer]);

  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === "visible") {
        seriesAudioPlayer.syncVisibility();
        bookTransportRef.current?.sync();
      }
    };
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    return () => { document.removeEventListener("visibilitychange", sync); window.removeEventListener("pageshow", sync); };
  }, []);

  useEffect(() => {
    onPlaybackStateChange?.(state);
  }, [onPlaybackStateChange, state]);

  useEffect(() => {
    const activeSeries =
      contentId && usesSeriesPlayer
        ? seriesAudioPlayer.getActiveStateForBook(contentId)
        : null;
    const activeHandoff = Boolean(
      contentId && seriesAudioPlayer.isPlayingHandoffFor(contentId),
    );
    lastSeriesPhaseRef.current = null;
    lastSeriesPositionSecondRef.current = -1;
    lastSeriesPageRef.current = -1;

    if (activeSeries) {
      pendingSeriesPageRef.current =
        activeSeries.pageIndex !== currentPageIndexRef.current
          ? activeSeries.pageIndex
          : null;
      previousPageIndexRef.current = currentPageIndexRef.current;
      previousLanguageModeRef.current = languageMode;
      initialPositionConsumedRef.current = true;
      autoStartedRef.current = true;
      applySeriesSnapshot(activeSeries);
      return;
    }

    if (!activeHandoff) {
      cancelCurrentSession(false);
    }
    pendingSeriesPageRef.current = null;
    previousPageIndexRef.current = currentPageIndex;
    previousLanguageModeRef.current = languageMode;
    initialPositionConsumedRef.current = false;
    dispatch({
      type: "RESET",
      pageIndex: currentPageIndex,
      languageMode,
      autoAdvance,
      positionMs: initialPositionMs,
    });
    // Story changes are the only hard reset boundary. Page, language and
    // playback-setting changes are handled by the focused effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyKey]);

  useEffect(() => {
    if (pendingSeriesPageRef.current !== null) {
      if (currentPageIndex === pendingSeriesPageRef.current) {
        pendingSeriesPageRef.current = null;
        previousPageIndexRef.current = currentPageIndex;
        return;
      }
      if (currentPageIndex === previousPageIndexRef.current) {
        return;
      }
      pendingSeriesPageRef.current = null;
    }
    const previousPageIndex = previousPageIndexRef.current;
    if (previousPageIndex === currentPageIndex) return;
    previousPageIndexRef.current = currentPageIndex;
    if (usesSeriesPlayer && contentId && seriesAudioPlayer.getActiveStateForBook(contentId)) {
      seriesAudioPlayer.selectPage(currentPageIndex);
      return;
    }
    if (bookTransportRef.current) {
      if (bookTransportRef.current.pageIndex !== currentPageIndex) bookTransportRef.current.selectPage(currentPageIndex);
      return;
    }
    const continuePlayback =
      stateRef.current.status === "playing" ||
      stateRef.current.status === "loading";
    cancelCurrentSession();
    dispatch({
      type: "PAGE_SELECTED",
      pageIndex: currentPageIndex,
      continuePlayback,
    });
    if (continuePlayback) {
      const timer = window.setTimeout(() => void startPagePlayback(0), 0);
      return () => window.clearTimeout(timer);
    }
  }, [cancelCurrentSession, contentId, currentPageIndex, languageMode, startPagePlayback, usesSeriesPlayer]);

  useEffect(() => {
    const previousMode = previousLanguageModeRef.current;
    if (previousMode === languageMode) return;
    previousLanguageModeRef.current = languageMode;
    const restart = languageRestartRef.current;
    languageRestartRef.current = false;
    // On return the parent restores the live language after the toolbar has
    // already applied the player snapshot. A manual switch stops that session.
    if (!restart && usesSeriesPlayer && contentId &&
        seriesAudioPlayer.getActiveStateForBook(contentId)?.languageMode === languageMode) {
      dispatch({ type: "SERIES_LANGUAGE_RESTORED", languageMode });
      return;
    }
    dispatch({ type: "LANGUAGE_CHANGED", languageMode, restart });
    if (restart) {
      const timer = window.setTimeout(() => void startPagePlayback(0), 0);
      return () => window.clearTimeout(timer);
    }
  }, [contentId, languageMode, startPagePlayback, usesSeriesPlayer]);

  useEffect(() => {
    dispatch({ type: "AUTO_ADVANCE_CHANGED", autoAdvance });
  }, [autoAdvance]);

  useEffect(() => {
    if (!turnModeActive && stateRef.current.status !== "idle") {
      stopPlayback();
    }
  }, [stopPlayback, turnModeActive]);

  useEffect(() => {
    return () => {
      runRef.current += 1;
      sessionAbortRef.current?.abort();
      handoffUnsubRef.current?.();
      handoffUnsubRef.current = null;
      if (!seriesAudioPlayer.isActive()) {
        clearMedia(false);
        clearMediaSession();
      }
      onHighlightChange(null);
    };
  }, [clearMedia, onHighlightChange]);

  // Wait for the controlled page and reading mode before starting page one.
  useEffect(() => {
    if (!restartBookPendingRef.current || currentPageIndex !== 0 || !turnModeActive) return;
    restartBookPendingRef.current = false;
    void startPagePlayback(0);
  });

  useEffect(() => {
    if (!autoStart || autoStartedRef.current || !turnModeActive) return;
    autoStartedRef.current = true;
    initialPositionConsumedRef.current = true;
    if (contentId && seriesAudioPlayer.isPlayingHandoffFor(contentId)) {
      if (preferCloudTts && !currentWholeBookAudio && !activeFamilyVoiceRef.current) {
        const prefetchController = new AbortController();
        sessionAbortRef.current = prefetchController;
        void pageNarration(languageMode, prefetchController.signal).request(0).catch(
          () => undefined,
        );
      }
      handoffUnsubRef.current = seriesAudioPlayer.whenHandoffAnnouncementEnds(
        contentId,
        () => {
          handoffUnsubRef.current = null;
          void startPagePlayback(0);
        },
      );
      return;
    }
    // An explicit Listen action can resume a saved page. Series handoffs above start at zero.
    void startPagePlayback(initialPositionMs);
  }, [
    autoStart,
    initialPositionMs,
    contentId,
    currentPageIndex,
    currentWholeBookAudio,
    languageMode,
    preferCloudTts,
    pageNarration,
    startPagePlayback,
    turnModeActive,
  ]);

  const continuousControl = onContinuousPlaybackChange ? (
    <label className="library-auto-advance-toggle">
      <input type="checkbox" checked={continuousPlayback} onChange={event => onContinuousPlaybackChange(event.target.checked)} />
      <span>{t("连续播放：听完后语音提示并播放同系列下一本", "Continue to the next book in this series")}</span>
    </label>
  ) : null;

  const primaryLabel =
    state.status === "loading"
      ? t("正在准备…", "Preparing…")
      : state.status === "playing"
        ? t("暂停", "Pause")
        : state.status === "paused"
          ? t("继续播放", "Resume")
          : state.status === "ended"
            ? t("重新听", "Restart")
            : state.status === "error"
              ? t("重试播放", "Retry")
              : resumeLabel || t("播放故事", "Play story");

  const playbackStatusLabel =
    state.status === "loading"
      ? t("正在准备", "Preparing")
      : state.status === "playing"
        ? t("播放中", "Playing")
        : state.status === "paused"
          ? t("已暂停", "Paused")
          : state.status === "ended"
            ? t("已播放完", "Finished")
            : state.status === "error"
              ? t("播放失败", "Playback failed")
              : t("等待播放", "Ready");
  const displayMessage = !isEn ? state.message
    : state.message === SLEEP_TIMER_TRIGGERED_MESSAGE || state.message === SLEEP_TIMER_BOOKS_DONE_MESSAGE
      ? "Sleep timer finished"
      : playbackStatusLabel;


  if (compactControls) {
    const modeBarNode = (
      <div className="library-reader-mode-bar">
        <div
          className="library-reader-mode-switch"
          role="group"
          aria-label={t("切换阅读方式", "Reading mode")}
        >
          <button
            type="button"
            className={`library-reader-mode-btn ${
              readerMode === "turn" ? "library-reader-mode-btn-active" : ""
            }`}
            aria-pressed={readerMode === "turn"}
            onClick={() => onReaderModeChange?.("turn")}
          >
            {t("翻页阅读", "Pages")}
          </button>
          <button
            type="button"
            className={`library-reader-mode-btn ${
              readerMode === "album" ? "library-reader-mode-btn-active" : ""
            }`}
            aria-pressed={readerMode === "album"}
            onClick={() => onReaderModeChange?.("album")}
          >
            {t("精装阅读", "Album")}
          </button>
        </div>
      </div>
    );

    const bubbleProgressRatio =
      pages.length > 0
        ? Math.max(0, Math.min(1, (currentPageIndex + 1) / pages.length))
        : 0;
    const bubbleRingCircumference = 2 * Math.PI * 25;
    const bubbleRingOffset = bubbleRingCircumference * (1 - bubbleProgressRatio);

    return (
      <>
        {mobileHeaderModeSlot
          ? createPortal(modeBarNode, mobileHeaderModeSlot)
          : modeBarNode}

        {miniCollapsed ? (
          <div
            className="library-reader-mini-bubble-wrap"
            data-playback-status={state.status}
          >
            <button
              type="button"
              className="library-reader-mini-bubble-btn"
              aria-label={t(
                `展开迷你播放器：${bookTitle || "当前绘本"}`,
                `Expand mini player: ${bookTitle || "Current book"}`,
              )}
              title={t("展开播放器", "Expand player")}
              onClick={() => setMiniCollapsed(false)}
            >
              <svg
                className="library-reader-mini-bubble-ring"
                viewBox="0 0 56 56"
                aria-hidden="true"
              >
                <circle
                  className="library-reader-mini-bubble-track"
                  cx="28"
                  cy="28"
                  r="25"
                />
                <circle
                  className="library-reader-mini-bubble-fill"
                  cx="28"
                  cy="28"
                  r="25"
                  strokeDasharray={bubbleRingCircumference}
                  strokeDashoffset={bubbleRingOffset}
                />
              </svg>
              <span
                className={`library-reader-mini-bubble-cover ${
                  state.status === "playing" ? "is-playing" : ""
                }`}
                aria-hidden="true"
              >
                {bookCover || pages[0]?.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={bookCover || pages[0]?.imageUrl}
                    alt=""
                  />
                ) : (
                  <BookOpenText size={20} weight="duotone" />
                )}
              </span>
              <span
                className={`library-reader-mini-bubble-badge ${
                  state.status === "playing" ? "" : "is-muted"
                }`}
                aria-hidden="true"
              >
                {state.status === "loading" ? (
                  <SpinnerGap size={11} className="library-reader-control-spinner" />
                ) : state.status === "playing" ? (
                  <span className="library-reader-mini-bubble-eq">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <Play size={10} weight="fill" />
                )}
              </span>
            </button>
          </div>
        ) : null}

        <div
          className={`library-reader-control-bar${miniCollapsed ? " is-collapsed" : ""}`}
          data-playback-status={state.status}
          hidden={miniCollapsed}
        >
          <div className="library-reader-control-left">
            <button
              type="button"
              className={`library-reader-mini-book ${
                state.status === "playing" ? "is-playing" : ""
              }`}
              aria-label={
                bookTitle
                  ? t(`回到绘本：${bookTitle}`, `Back to book: ${bookTitle}`)
                  : t("回到绘本画面", "Back to book")
              }
              title={bookTitle || t("回到绘本画面", "Back to book")}
              onClick={() => {
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <span
                className={`library-reader-mini-cover ${
                  state.status === "playing" ? "is-playing" : ""
                }`}
                aria-hidden="true"
              >
                {bookCover || pages[0]?.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={bookCover || pages[0]?.imageUrl}
                    alt=""
                  />
                ) : (
                  <BookOpenText aria-hidden="true" weight="duotone" />
                )}
              </span>
              <span className="library-reader-mini-meta">
                <strong className="library-reader-mini-title">
                  {bookTitle || t("当前绘本", "Current book")}
                </strong>
                <small className="library-reader-mini-sub">
                  {sleepTimerBadge
                    ? `${t("定时", "Timer")} ${sleepTimerBadge}`
                    : `${currentPageIndex + 1} / ${pages.length}`}
                </small>
              </span>
            </button>
          </div>

          <div
            className="library-reader-transport"
            role="group"
            aria-label={t("播放控制", "Playback controls")}
          >
            {onSwitchAdjacentBook ? (
              <button
                type="button"
                className="library-reader-icon-btn library-reader-adjacent-btn"
                aria-label={t("上一本", "Previous book")}
                title={t("上一本", "Previous book")}
                disabled={!canSwitchPreviousBook}
                onClick={() => onSwitchAdjacentBook(-1)}
              >
                <SkipBack aria-hidden="true" weight="fill" />
              </button>
            ) : null}

            <button
              type="button"
              className="library-reader-icon-btn library-reader-play-btn"
              aria-label={primaryLabel}
              title={primaryLabel}
              onClick={handlePrimaryAction}
              disabled={state.status === "loading"}
            >
              {state.status === "loading" ? (
                <SpinnerGap
                  aria-hidden="true"
                  className="library-reader-control-spinner"
                />
              ) : state.status === "playing" ? (
                <Pause aria-hidden="true" weight="fill" />
              ) : (
                <Play aria-hidden="true" weight="fill" />
              )}
            </button>

            {onSwitchAdjacentBook ? (
              <button
                type="button"
                className="library-reader-icon-btn library-reader-adjacent-btn"
                aria-label={t("下一本", "Next book")}
                title={t("下一本", "Next book")}
                disabled={!canSwitchFollowingBook}
                onClick={() => onSwitchAdjacentBook(1)}
              >
                <SkipForward aria-hidden="true" weight="fill" />
              </button>
            ) : null}
          </div>

          <div className="library-reader-control-actions">
            {favoriteControl ? (
              <span className="library-reader-control-fav">{favoriteControl}</span>
            ) : null}
            <button
              type="button"
              className="library-reader-icon-btn library-reader-restart-btn"
              onClick={restartBook}
              aria-label={t("从第一页重新听", "Restart from page 1")}
              title={t("从第一页重新听", "Restart from page 1")}
            >
              <ArrowClockwise aria-hidden="true" />
            </button>
            <span className="library-reader-control-status" aria-live="polite">
              {playbackStatusLabel}
            </span>

            {playlist.length > 0 ? (
              <button
                type="button"
                className={`library-reader-icon-btn library-reader-order-btn ${
                  playbackOrderMode !== "list" ? "is-active" : ""
                }`}
                aria-label={t(
                  `播放模式：${playbackOrderLabel}，点击切换`,
                  `Playback mode: ${playbackOrderLabel}. Click to switch`,
                )}
                title={playbackOrderLabel}
                onClick={handleCyclePlaybackOrderMode}
              >
                {playbackOrderMode === "single" ? (
                  <RepeatOnce aria-hidden="true" weight="bold" />
                ) : playbackOrderMode === "shuffle" ? (
                  <Shuffle aria-hidden="true" weight="bold" />
                ) : (
                  <Repeat aria-hidden="true" weight="regular" />
                )}
              </button>
            ) : null}

            {playlistControl}

            <div className="library-reader-settings-menu">
              <button
                type="button"
                className={`library-reader-icon-btn library-reader-settings-btn ${
                  settingsOpen || sleepTimerActive ? "is-active" : ""
                }`}
                aria-label={t("更多与播放设置", "More and playback settings")}
                title={
                  sleepTimerActive
                    ? isEn
                      ? `More (Sleep timer: ${sleepTimerStatusText})`
                      : `更多（定时关闭：${sleepTimerStatusText}）`
                    : t("更多与播放设置", "More and playback settings")
                }
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen(true)}
              >
                <PlaybackSettingsIcon />
                {sleepTimerActive ? (
                  <span className="library-reader-more-dot" aria-hidden="true" />
                ) : null}
              </button>
            </div>

            <button
              type="button"
              className="library-reader-icon-btn library-reader-collapse-btn"
              aria-label={t("收起为悬浮气泡", "Minimize to floating bubble")}
              title={t("收起为悬浮气泡", "Minimize to floating bubble")}
              onClick={() => {
                setSettingsOpen(false);
                setMiniCollapsed(true);
              }}
            >
              <CaretDown aria-hidden="true" weight="bold" />
            </button>
          </div>

        {settingsOpen && typeof document !== "undefined"
          ? createPortal(
              <div
                className="library-reader-settings-backdrop"
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    setSettingsOpen(false);
                  }
                }}
              >
                <div
                  className="library-reader-settings-dialog"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby={settingsTitleId}
                >
                  <header className="library-reader-settings-header">
                    <strong id={settingsTitleId}>{t("阅读与播放设置", "Reading and playback settings")}</strong>
                    <button
                      type="button"
                      className="library-reader-settings-close"
                      aria-label={t("关闭设置", "Close settings")}
                      onClick={() => setSettingsOpen(false)}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </header>

                  <div className="library-reader-settings-body">
                    {readerMode === "album" && albumSettings ? (
                      <section
                        className="library-reader-settings-section"
                        aria-label={t("精装外观与导出", "Album appearance and export")}
                      >
                        <span className="library-reader-settings-label">
                          {t("精装纸张配色", "Paper theme")}
                        </span>
                        <div
                          className="library-reader-album-themes"
                          role="group"
                          aria-label={t("选择精装纸张配色", "Choose paper theme")}
                        >
                          {ALBUM_THEME_KEYS.map((key) => {
                            const item = paperThemes[key];
                            const active = albumSettings.theme === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                className={`library-reader-album-theme-chip ${
                                  active ? "is-active" : ""
                                }`}
                                aria-pressed={active}
                                onClick={() => albumSettings.onThemeChange(key)}
                              >
                                <span
                                  className="library-reader-album-swatch"
                                  style={{
                                    background: `linear-gradient(135deg, ${item.ink} 50%, ${item.paper} 50%)`,
                                  }}
                                  aria-hidden="true"
                                />
                                <span>{isEn ? item.en : item.name}</span>
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          className="library-reader-album-pdf-btn"
                          disabled={
                            !albumSettings.allImagesReady ||
                            albumSettings.pdfPage !== null
                          }
                          onClick={albumSettings.onExportPdf}
                          title={
                            albumSettings.allImagesReady
                              ? t("导出高清精装 PDF", "Export high-resolution PDF")
                              : t("全部插图加载完成后可导出 PDF", "PDF export is available when all illustrations have loaded")
                          }
                        >
                          {albumSettings.pdfPage !== null ? (
                            <>
                              <SpinnerGap
                                className="library-reader-control-spinner"
                                aria-hidden="true"
                              />
                              <span>
                                {t("导出中", "Exporting")} {albumSettings.pdfPage}/
                                {albumSettings.totalOpenings}
                              </span>
                            </>
                          ) : (
                            <>
                              <DownloadSimple aria-hidden="true" />
                              <span>{t("导出精装 PDF", "Export album PDF")}</span>
                            </>
                          )}
                        </button>
                        {albumSettings.pdfError ? (
                          <p
                            className="library-reader-settings-error"
                            role="alert"
                          >
                            {albumSettings.pdfError}
                          </p>
                        ) : null}
                      </section>
                    ) : null}

                    <section className="library-reader-settings-section">
                      <span className="library-reader-settings-label">
                        {t("朗读语言", "Narration language")}
                      </span>
                      <div
                        className="segmented-buttons"
                        role="group"
                        aria-label={t("朗读语言", "Narration language")}
                      >
                        {NARRATION_OPTIONS.map((item) => (
                          <button
                            key={item.mode}
                            type="button"
                            className={`secondary-btn ${
                              languageMode === item.mode
                                ? "secondary-btn-active"
                                : ""
                            }`}
                            aria-pressed={languageMode === item.mode}
                            onClick={() => handleLanguageModeChange(item.mode)}
                          >
                            {isEn ? ({ zh: "Chinese", en: "English", "zh-en": "Bilingual" })[item.mode] : item.label}
                          </button>
                        ))}
                      </div>
                    </section>

                    {readyVoices.length > 0 && session?.access_token ? (
                      <section className="library-reader-settings-section">
                        <span className="library-reader-settings-label">
                          {t("朗读声音", "Narrator")}
                        </span>
                        <div
                          className="segmented-buttons"
                          role="group"
                          aria-label={t("朗读声音", "Narrator")}
                        >
                          <button
                            type="button"
                            className={`secondary-btn ${
                              !selectedFamilyVoiceId
                                ? "secondary-btn-active"
                                : ""
                            }`}
                            aria-pressed={!selectedFamilyVoiceId}
                            onClick={() => handleFamilyVoiceChange("")}
                          >
                            {t("标准旁白", "Default voice")}
                          </button>
                          {readyVoices.map((voice) => (
                            <button
                              key={voice.characterId}
                              type="button"
                              className={`secondary-btn ${
                                selectedFamilyVoiceId === voice.characterId
                                  ? "secondary-btn-active"
                                  : ""
                              }`}
                              aria-pressed={
                                selectedFamilyVoiceId === voice.characterId
                              }
                              onClick={() =>
                                handleFamilyVoiceChange(voice.characterId)
                              }
                            >
                              {voice.displayName}
                            </button>
                          ))}
                        </div>
                      </section>
                    ) : null}

                    <PlaybackSpeedPicker browserVoice={state.source === "browser"} />

                    {playlist.length > 0 ? (
                      <section className="library-reader-settings-section">
                        <span className="library-reader-settings-label">
                          {t("播放顺序", "Playback mode")}
                        </span>
                        <div
                          className="segmented-buttons"
                          role="group"
                          aria-label={t("播放顺序", "Playback mode")}
                        >
                          {(
                            [
                              {
                                mode: "list" as const,
                                label: t("列表循环", "Repeat all"),
                              },
                              {
                                mode: "single" as const,
                                label: t("单本循环", "Repeat one"),
                              },
                              {
                                mode: "shuffle" as const,
                                label: t("随机播放", "Shuffle"),
                              },
                            ] as const
                          ).map((item) => (
                            <button
                              key={item.mode}
                              type="button"
                              className={`secondary-btn ${
                                playbackOrderMode === item.mode
                                  ? "secondary-btn-active"
                                  : ""
                              }`}
                              aria-pressed={playbackOrderMode === item.mode}
                              onClick={() =>
                                seriesAudioPlayer.setPlaybackOrderMode(item.mode)
                              }
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </section>
                    ) : null}

                    <section className="library-reader-settings-section">
                      <span className="library-reader-settings-label">
                        {t("播放偏好", "Playback preferences")}
                      </span>
                      <label className="library-auto-advance-toggle">
                        <input
                          type="checkbox"
                          checked={autoAdvance}
                          onChange={(event) =>
                            onAutoAdvanceChange(event.target.checked)
                          }
                        />
                        <span>{t("播放完成后自动翻到下一页", "Turn pages automatically")}</span>
                      </label>
                      {continuousControl}
                    </section>

                    <section className="library-reader-settings-section">
                      <div className="library-sleep-timer-head">
                        <div className="library-sleep-timer-head-copy">
                          <span className="library-reader-settings-label library-reader-timer-label">
                            <Timer size={14} weight={sleepTimerActive ? "fill" : "regular"} aria-hidden="true" />
                            {t("定时关闭", "Sleep timer")}
                          </span>
                          {sleepTimerActive ? (
                            <span className="library-sleep-timer-status" aria-live="polite">
                              {sleepTimerStatusText}
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={sleepTimerActive}
                          aria-label={
                            sleepTimerActive
                              ? t("关闭定时", "Turn off sleep timer")
                              : t("开启定时", "Turn on sleep timer")
                          }
                          className={`library-sleep-timer-switch${sleepTimerActive ? " is-on" : ""}`}
                          onClick={() => sleepTimer.toggle(allowMultiBookTimer)}
                        >
                          <span className="library-sleep-timer-switch-thumb" aria-hidden="true" />
                        </button>
                      </div>
                      <div
                        className="library-sleep-timer-grid"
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
                              className={`library-sleep-timer-option${
                                selected ? " is-selected" : ""
                              }`}
                              aria-pressed={selected}
                              onClick={() =>
                                handleSelectSleepTimer(selected ? "off" : option.id)
                              }
                            >
                              <span>{getLocalizedSleepTimerOptionLabel(option, locale)}</span>
                              {selected ? <Check aria-hidden="true" weight="bold" /> : null}
                            </button>
                          );
                        })}
                      </div>
                    </section>

                    {onEnterBedtimeMode ? (
                      <section className="library-reader-settings-section">
                        <span className="library-reader-settings-label">
                          {t("睡眠模式", "Bedtime mode")}
                        </span>
                        <button
                          type="button"
                          className="library-reader-bedtime-btn library-reader-bedtime-setting-btn"
                          aria-label={t("进入睡前模式", "Enter bedtime mode")}
                          title={t("进入睡前模式", "Enter bedtime mode")}
                          onClick={() => {
                            setSettingsOpen(false);
                            onEnterBedtimeMode();
                          }}
                        >
                          <MoonStars aria-hidden="true" weight="fill" />
                          <span>{t("进入睡前低刺激阅读模式", "Enter dimmed bedtime reading")}</span>
                        </button>
                      </section>
                    ) : null}

                    <div className="library-reader-settings-actions">
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => {
                          setSettingsOpen(false);
                          restartBook();
                        }}
                        disabled={state.status === "loading"}
                      >
                        <ArrowClockwise aria-hidden="true" />
                        {t("从第一页重新听", "Restart from page 1")}
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => {
                          setSettingsOpen(false);
                          stopPlayback();
                        }}
                        disabled={state.status === "idle"}
                      >
                        <Stop aria-hidden="true" weight="fill" />
                        {t("停止", "Stop")}
                      </button>
                    </div>

                    <p className="library-reader-settings-hint">
                      {continuousPlayback && onContinuousPlaybackChange
                        ? t("按播放列表顺序播放，切换下一本前会先语音提示，到系列最后一本停止。", "Announce and play each book in order until the series ends.")
                        : t("听完当前绘本后停止。", "Stop at the end of this book.")}
                    </p>
                    {state.message ? (
                      <p
                        className="library-reader-settings-hint"
                        aria-live="polite"
                      >
                        {displayMessage}
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}

        <audio ref={audioRef} preload="metadata" hidden />

        {state.message === SLEEP_TIMER_TRIGGERED_MESSAGE ||
        state.message === SLEEP_TIMER_BOOKS_DONE_MESSAGE ? (
          <div className="library-sleep-timer-notice" role="status" aria-live="polite">
            {displayMessage}
          </div>
        ) : null}

        {state.error ? (
          <div
            className="tool-error library-playback-error library-reader-control-error"
            role="alert"
          >
            <span>{(!isEn && state.error.message) || t("播放失败，点击重试。", "Playback failed. Tap to retry.")}</span>
            {familyVoiceFailed ? (
              <button type="button" onClick={handleFallbackToStandardVoice}>
                {t("切回标准旁白继续", "Use default voice")}
              </button>
            ) : null}
            {state.error.retryable ? (
              <button type="button" onClick={replayCurrentPage}>
                {t("点击重试", "Retry")}
              </button>
            ) : null}
          </div>
        ) : null}
        </div>
      </>
    );
  }

  return (
    <div className="tool-panel library-narration-panel" data-playback-status={state.status}>
      <div className="library-narration-heading">
        <div>
          <h3>{t("有声阅读", "Read aloud")}</h3>
          <p>{t("打开即可播放；不需要录音，也不会请求麦克风权限。", "No recording or microphone access needed.")}</p>
        </div>
        <span className="library-playback-state" aria-live="polite">
          {playbackStatusLabel}
        </span>
      </div>

      <div className="library-playback-main-actions">
      {favoriteControl}
      <button type="button" className="library-reader-icon-btn" onClick={restartBook} aria-label={t("重新听", "Restart")} title={t("重新听", "Restart")}>
        <ArrowClockwise aria-hidden="true" />
      </button>
      <button
        type="button"
        className="library-playback-primary"
        aria-label={primaryLabel}
        title={primaryLabel}
        onClick={handlePrimaryAction}
        disabled={state.status === "loading"}
      >
        {state.status === "loading" ? (
          <SpinnerGap aria-hidden="true" className="library-reader-control-spinner" />
        ) : state.status === "playing" ? (
          <Pause aria-hidden="true" weight="fill" />
        ) : (
          <Play aria-hidden="true" weight="fill" />
        )}
        <span className="library-playback-primary-label">{primaryLabel}</span>
      </button>
      {playlistControl}
      <LibrarySleepTimer
        allowMultiBook={playlist.length > 1}
        variant="panel"
      />
      </div>

      <div className="library-playback-secondary-actions">
        <button
          type="button"
          className="secondary-btn library-playback-replay-btn"
          aria-label={t("重播当前页", "Replay page")}
          title={t("重播当前页", "Replay page")}
          onClick={replayCurrentPage}
          disabled={state.status === "loading"}
        >
          <ArrowClockwise aria-hidden="true" />
          {t("重播当前页", "Replay page")}
        </button>
        <button
          type="button"
          className="secondary-btn"
          aria-label={t("停止播放", "Stop playback")}
          title={t("停止播放", "Stop playback")}
          onClick={stopPlayback}
          disabled={state.status === "idle"}
        >
          <Stop aria-hidden="true" weight="fill" />
          {t("停止", "Stop")}
        </button>
      </div>

      <details className="library-playback-settings">
        <summary>{t("语言与播放设置", "Language and playback settings")}</summary>
        <div className="segmented-buttons" role="group" aria-label={t("朗读语言", "Narration language")}>
          {NARRATION_OPTIONS.map((item) => (
            <button
              key={item.mode}
              type="button"
              className={`secondary-btn ${
                languageMode === item.mode ? "secondary-btn-active" : ""
              }`}
              aria-pressed={languageMode === item.mode}
              onClick={() => handleLanguageModeChange(item.mode)}
            >
              {isEn ? ({ zh: "Chinese", en: "English", "zh-en": "Bilingual" })[item.mode] : item.label}
            </button>
          ))}
        </div>
        {readyVoices.length > 0 && session?.access_token ? (
          <div className="library-family-voice-picker">
            <span className="library-family-voice-label">{t("朗读声音", "Narrator")}</span>
            <div className="segmented-buttons" role="group" aria-label={t("朗读声音", "Narrator")}>
              <button
                type="button"
                className={`secondary-btn ${
                  !selectedFamilyVoiceId ? "secondary-btn-active" : ""
                }`}
                aria-pressed={!selectedFamilyVoiceId}
                onClick={() => handleFamilyVoiceChange("")}
              >
                {t("标准旁白", "Default voice")}
              </button>
              {readyVoices.map((voice) => (
                <button
                  key={voice.characterId}
                  type="button"
                  className={`secondary-btn ${
                    selectedFamilyVoiceId === voice.characterId
                      ? "secondary-btn-active"
                      : ""
                  }`}
                  aria-pressed={selectedFamilyVoiceId === voice.characterId}
                  onClick={() => handleFamilyVoiceChange(voice.characterId)}
                >
                  {voice.displayName}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <PlaybackSpeedPicker browserVoice={state.source === "browser"} />
        <label className="library-auto-advance-toggle">
          <input
            type="checkbox"
            checked={autoAdvance}
            onChange={(event) => onAutoAdvanceChange(event.target.checked)}
          />
          <span>{t("当前页播放完成后自动翻到下一页", "Turn pages automatically")}</span>
        </label>
        {continuousControl}
              <p>{continuousPlayback && onContinuousPlaybackChange ? t("按播放列表顺序播放，切换下一本前会先语音提示，到系列最后一本停止。", "Announce and play each book in order until the series ends.") : t("听完当前绘本后停止。", "Stop at the end of this book.")}</p>
      </details>

      <audio ref={audioRef} preload="metadata" hidden />

      {state.message ? (
        <p className="tool-meta" aria-live="polite">
          {displayMessage}
        </p>
      ) : null}
      {state.error ? (
        <div className="tool-error library-playback-error" role="alert">
          <span>{(!isEn && state.error.message) || t("播放失败，点击重试。", "Playback failed. Tap to retry.")}</span>
          {familyVoiceFailed ? (
            <button type="button" onClick={handleFallbackToStandardVoice}>
              {t("切回标准旁白继续", "Use default voice")}
            </button>
          ) : null}
          {state.error.retryable ? (
            <button type="button" onClick={replayCurrentPage}>
              {t("点击重试", "Retry")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

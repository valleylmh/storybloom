"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LibraryBookAudioSet } from "@/lib/library-book-audio";
import { selectVideoRecording } from "@/lib/video-book-recording";
import {
  ArrowRight,
  Check,
  FilmSlate,
  Microphone,
  Plus,
  SpinnerGap,
  Trash,
  UsersThree,
  Waveform,
  X,
} from "@phosphor-icons/react";
import TrialVoiceDialog from "@/components/book/TrialVoiceDialog";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useUserFamilyVoices } from "@/hooks/useUserFamilyVoices";
import type { FamilyVoiceOption } from "@/lib/family-voice-client";
import { useTrialVoice } from "@/lib/trial-voice-client";
import {
  createStoryVideoFilename,
  getStoryVideoReadinessError,
  type StoryVideoAudioAsset,
  type StoryVideoNarrationMode,
} from "@/lib/story-video";
import { useAuth } from "@/hooks/useAuth";
import { trackA7sEvent } from "@/lib/a7s";
import { isFamilyVoiceCloningEnabled } from "@/lib/family-voice";
import { listFamilyCharacterVoices } from "@/lib/repositories/family-character-voice-repository";
import type { Edition } from "@/lib/story-edition";
import type { StoryPage } from "@/types";
import studio from "@/components/book/StoryWorkbench.module.css";

type VideoStatus = "idle" | "preparing" | "rendering" | "complete" | "error";

const VIDEO_NARRATION_OPTIONS: Array<{
  mode: StoryVideoNarrationMode;
  label: string;
  enLabel: string;
  shortLabel: string;
  enShortLabel: string;
}> = [
  { mode: "zh", label: "中文", enLabel: "Chinese", shortLabel: "中", enShortLabel: "ZH" },
  { mode: "en", label: "English", enLabel: "English", shortLabel: "英", enShortLabel: "EN" },
  { mode: "zh-en", label: "双语", enLabel: "Bilingual", shortLabel: "双", enShortLabel: "BI" },
  { mode: "none", label: "无旁白", enLabel: "No narration", shortLabel: "无", enShortLabel: "Off" },
];

const FAMILY_VOICE_CLONING_ENABLED = isFamilyVoiceCloningEnabled();

type CachedRenderedVideo = {
  blob: Blob;
  extension: "mp4" | "webm";
};

const MAX_CACHED_VIDEOS = 4;
const MAX_CACHED_AUDIO_SETS = 12;
const renderedVideoCache = new Map<string, CachedRenderedVideo>();
const lastRenderedModeCache = new Map<string, StoryVideoNarrationMode>();
const sharedAudioCache = new Map<string, StoryVideoAudioAsset[]>();

function putBoundedCache<T>(map: Map<string, T>, key: string, value: T, limit: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export default function StoryVideoPanel({
  libraryAudio,
  title,
  pages,
  totalPages,
  disabled,
  familyCharacterId,
  compact = false,
  format = "vertical",
  edition,
  dedication,
  en = false,
  tone = "studio",
  onBusyChange,
}: {
  title: string;
  pages: StoryPage[];
  totalPages: number;
  libraryAudio?: LibraryBookAudioSet;
  disabled: boolean;
  familyCharacterId?: string;
  compact?: boolean;
  format?: "flipbook" | "vertical";
  edition?: Partial<Edition>;
  dedication?: string;
  en?: boolean;
  tone?: "studio" | "library";
  onBusyChange?: (busy: boolean) => void;
}) {
  const { isEn: localeIsEn } = useLocale();
  const isEn = Boolean(en || localeIsEn);
  const t = (zh: string, enText: string) => (isEn ? enText : zh);
  const {
    session,
    supabase,
    loading: authLoading,
    error: authError,
  } = useAuth();
  const [familyVoiceState, setFamilyVoiceState] = useState<
    "checking" | "absent" | "present" | "error"
  >(
    format !== "flipbook" && FAMILY_VOICE_CLONING_ENABLED && familyCharacterId
      ? "checking"
      : "absent",
  );
  const [familyVoiceRevision, setFamilyVoiceRevision] = useState<string>();
  const [familyVoiceError, setFamilyVoiceError] = useState<string | null>(null);
  const [familyVoiceRetryKey, setFamilyVoiceRetryKey] = useState(0);
  const contentCacheKey = useMemo(
    () =>
      [
        title.trim(),
        format,
        pages
          .map(
            (page) =>
              `${page.page}:${page.editRevision ?? 0}:${page.zhText}:${page.enText}:${page.imageUrl ?? ""}`,
          )
          .join("|"),
        JSON.stringify(edition ?? null),
        dedication ?? "",
        isEn ? "en" : "zh",
      ].join("::"),
    [dedication, edition, isEn, format, pages, title],
  );
  const [narrationMode, setNarrationMode] = useState<StoryVideoNarrationMode>(
    () => lastRenderedModeCache.get(contentCacheKey) ?? "zh",
  );
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const [status, setStatus] = useState<VideoStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState(() =>
    isEn
      ? "Rendered locally right in your browser."
      : "生成过程在当前浏览器完成。",
  );
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoDialogOpen, setVideoDialogOpen] = useState(false);
  const [videoExtension, setVideoExtension] = useState<"mp4" | "webm">("mp4");
  const abortControllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const videoUrlRef = useRef<string | null>(null);
  const videoDialogRef = useRef<HTMLDivElement>(null);
  const videoCloseButtonRef = useRef<HTMLButtonElement>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const languageMenuRef = useRef<HTMLDivElement>(null);
  const languageTriggerRef = useRef<HTMLButtonElement>(null);
  const languageOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const readinessError = useMemo(
    () => getStoryVideoReadinessError(pages, totalPages),
    [pages, totalPages],
  );
  const isBusy = status === "preparing" || status === "rendering";

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    return () => {
      onBusyChange?.(false);
    };
  }, [onBusyChange]);
  const trial = useTrialVoice(format === "flipbook");
  const userFamilyVoices = useUserFamilyVoices(
    format === "flipbook" && narrationMode !== "none",
    familyCharacterId,
  );
  const [justSavedFamilyVoice, setJustSavedFamilyVoice] =
    useState<FamilyVoiceOption | null>(null);
  const availableFamilyVoices = useMemo(() => {
    if (!justSavedFamilyVoice) return userFamilyVoices.readyVoices;
    const exists = userFamilyVoices.readyVoices.some(
      (item) => item.characterId === justSavedFamilyVoice.characterId,
    );
    return exists
      ? userFamilyVoices.readyVoices
      : [justSavedFamilyVoice, ...userFamilyVoices.readyVoices];
  }, [justSavedFamilyVoice, userFamilyVoices.readyVoices]);
  const [flipbookVoiceSource, setFlipbookVoiceSource] = useState<
    "narrator" | "family" | "trial"
  >(() => (format === "flipbook" && Boolean(trial.sample) ? "trial" : "narrator"));
  const [selectedFamilyVoiceId, setSelectedFamilyVoiceId] = useState<string>("");
  const [trialDialogOpen, setTrialDialogOpen] = useState(false);
  const [recorderDefaultMode, setRecorderDefaultMode] = useState<"family" | "trial">("family");
  const [offerStandardFallback, setOfferStandardFallback] = useState(false);

  const selectedFamilyVoice = useMemo(() => {
    if (availableFamilyVoices.length === 0) return undefined;
    return (
      availableFamilyVoices.find((item) => item.characterId === selectedFamilyVoiceId) ||
      availableFamilyVoices[0]
    );
  }, [availableFamilyVoices, selectedFamilyVoiceId]);

  useEffect(() => {
    setJustSavedFamilyVoice(null);
    setSelectedFamilyVoiceId("");
    setFlipbookVoiceSource((current) => (current === "family" ? "narrator" : current));
  }, [session?.user.id]);

  useEffect(() => {
    if (flipbookVoiceSource === "trial" && !trial.sample) {
      setFlipbookVoiceSource("narrator");
    }
  }, [flipbookVoiceSource, trial.sample]);

  useEffect(() => {
    if (availableFamilyVoices.length === 0) {
      if (flipbookVoiceSource === "family") setFlipbookVoiceSource("narrator");
      return;
    }
    if (
      !selectedFamilyVoiceId ||
      !availableFamilyVoices.some((item) => item.characterId === selectedFamilyVoiceId)
    ) {
      setSelectedFamilyVoiceId(availableFamilyVoices[0].characterId);
    }
  }, [availableFamilyVoices, flipbookVoiceSource, selectedFamilyVoiceId]);

  const activeFamilyCharacterId =
    format === "flipbook"
      ? narrationMode !== "none" && flipbookVoiceSource === "family"
        ? selectedFamilyVoice?.characterId
        : undefined
      : familyVoiceState === "present"
        ? familyCharacterId
        : undefined;
  const activeFamilyVoiceRevision =
    format === "flipbook"
      ? selectedFamilyVoice?.revision
      : familyVoiceRevision;
  const activeTrialToken =
    format === "flipbook" &&
    narrationMode !== "none" &&
    flipbookVoiceSource === "trial" &&
    trial.sample
      ? trial.sample.token
      : undefined;
  const recording = selectVideoRecording(libraryAudio, narrationMode);
  const defaultVoiceKey = !recording ? "default" : "url" in recording
    ? `library:${recording.url}`
    : `library-pair:${recording.zh.url}:${recording.en.url}`;
  const activeVoiceKey = activeFamilyCharacterId
    ? `${activeFamilyCharacterId}:${activeFamilyVoiceRevision ?? ""}`
    : activeTrialToken
      ? `trial:${activeTrialToken}`
      : defaultVoiceKey;
  const currentVideoKey = `${contentCacheKey}::${narrationMode}::${activeVoiceKey}`;
  const currentAudioKey = `${title.trim()}::${pages.map((p) => `${p.page}:${p.zhText}:${p.enText}`).join("|")}::${narrationMode}::${activeVoiceKey}`;

  useEffect(() => {
    if (format === "flipbook" || !FAMILY_VOICE_CLONING_ENABLED || !familyCharacterId) {
      setFamilyVoiceState("absent");
      setFamilyVoiceError(null);
      return;
    }
    if (authLoading) {
      setFamilyVoiceState("checking");
      setFamilyVoiceError(null);
      return;
    }
    if (!supabase || !session) {
      setFamilyVoiceState("error");
      setFamilyVoiceError(
        authError ||
          t(
            "无法确认家庭角色的声音状态，请登录后重试。",
            "Sign in to verify your family character's voice status, then try again.",
          ),
      );
      return;
    }
    let active = true;
    setFamilyVoiceState("checking");
    setFamilyVoiceError(null);
    void (async () => {
      const initialVoices = await listFamilyCharacterVoices(
        supabase,
        {
          userId: session.user.id,
          familyCharacterId,
        },
        { missingRelation: "throw" },
      );
      if (initialVoices.length === 0) return initialVoices;
      const response = await fetch(
        `/api/family/characters/${familyCharacterId}/voice`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        },
      );
      if (!response.ok) {
        throw new Error("family-voice-status-refresh-failed");
      }
      return listFamilyCharacterVoices(
        supabase,
        {
          userId: session.user.id,
          familyCharacterId,
        },
        { missingRelation: "throw" },
      );
    })()
      .then((voices) => {
        if (!active) return;
        setFamilyVoiceRevision(voices[0]?.consent_confirmed_at);
        setFamilyVoiceState(voices.length > 0 ? "present" : "absent");
      })
      .catch(() => {
        if (!active) return;
        setFamilyVoiceState("error");
        setFamilyVoiceError(
          t(
            "家庭声音状态读取失败，请重试后再生成视频。",
            "Couldn't load family voice status. Please retry before generating the video.",
          ),
        );
      });
    return () => {
      active = false;
    };
  }, [
    authError,
    authLoading,
    familyCharacterId,
    familyVoiceRetryKey,
    session?.access_token,
    session?.user.id,
    supabase,
  ]);

  // Restore a previously generated video for this exact book/design/language
  // when reopening the dialog or switching back to an already-rendered mode.
  useEffect(() => {
    if (status === "preparing" || status === "rendering") return;
    const cached = renderedVideoCache.get(currentVideoKey);
    if (cached) {
      const nextUrl = URL.createObjectURL(cached.blob);
      replaceVideoUrl(nextUrl);
      setVideoExtension(cached.extension);
      setProgress(1);
      setProgressMessage(
        cached.extension === "mp4"
          ? t("MP4 视频已生成。", "MP4 video is ready.")
          : t("当前浏览器已生成 WebM 视频。", "WebM video is ready in this browser."),
      );
      setError(null);
      setStatus("complete");
    } else {
      replaceVideoUrl(null);
      setVideoDialogOpen(false);
      setStatus("idle");
      setProgress(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVideoKey]);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      abortControllerRef.current?.abort();
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!videoDialogOpen) {
      return;
    }

    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() => {
      videoCloseButtonRef.current?.focus();
    });

    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setVideoDialogOpen(false);
        return;
      }

      if (event.key !== "Tab" || !videoDialogRef.current) {
        return;
      }

      const focusableElements = Array.from(
        videoDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], video[controls][tabindex="0"], [tabindex]:not([tabindex="-1"])',
        ),
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (!firstElement || !lastElement) {
        return;
      }

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      } else if (!videoDialogRef.current.contains(document.activeElement)) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    window.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", handleDialogKeyDown);
      document.body.style.overflow = previousOverflow;
      videoPreviewRef.current?.pause();
      if (returnFocusRef.current?.isConnected) {
        returnFocusRef.current.focus();
      }
      returnFocusRef.current = null;
    };
  }, [videoDialogOpen]);

  useEffect(() => {
    if (!languageMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !languageMenuRef.current?.contains(event.target)
      ) {
        setLanguageMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setLanguageMenuOpen(false);
      languageTriggerRef.current?.focus();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [languageMenuOpen]);

  function replaceVideoUrl(nextUrl: string | null) {
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
    }
    videoUrlRef.current = nextUrl;
    setVideoUrl(nextUrl);
  }

  async function handleGenerateVideo(forceStandardVoice = false) {
    setLanguageMenuOpen(false);
    const currentReadinessError = getStoryVideoReadinessError(
      pages,
      totalPages,
    );
    if (disabled || currentReadinessError) {
      setError(
        currentReadinessError ||
          t("绘本插图还没有准备完成。", "Illustrations are not ready yet."),
      );
      return;
    }
    if (
      format !== "flipbook" &&
      familyCharacterId &&
      (familyVoiceState === "checking" || familyVoiceState === "error")
    ) {
      setError(
        t(
          "家庭声音状态尚未确认，请重试后再生成视频。",
          "Family voice status isn't ready yet. Please retry before generating.",
        ),
      );
      return;
    }
    const familyIdForRun = forceStandardVoice ? undefined : activeFamilyCharacterId;
    const familyRevisionForRun = familyIdForRun ? activeFamilyVoiceRevision : undefined;
    if (familyIdForRun && !session?.access_token) {
      setError(
        t(
          "登录状态已失效，请重新登录后再生成家庭声音视频。",
          "Your session expired. Sign in again to generate a family-voice video.",
        ),
      );
      return;
    }

    const trialTokenForRun = forceStandardVoice ? undefined : activeTrialToken;
    const voiceKeyForRun = familyIdForRun
      ? `${familyIdForRun}:${familyRevisionForRun ?? ""}`
      : trialTokenForRun
        ? `trial:${trialTokenForRun}`
        : defaultVoiceKey;
    const videoKeyForRun = `${contentCacheKey}::${narrationMode}::${voiceKeyForRun}`;
    const audioKeyForRun = `${title.trim()}::${pages.map((p) => `${p.page}:${p.zhText}:${p.enText}`).join("|")}::${narrationMode}::${voiceKeyForRun}`;

    runIdRef.current += 1;
    const runId = runIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setVideoDialogOpen(false);
    replaceVideoUrl(null);
    setError(null);
    setOfferStandardFallback(false);
    setStatus("preparing");
    setProgress(0);
    setProgressMessage(
      t("正在加载浏览器视频引擎", "Loading in-browser video engine…"),
    );

    try {
      const { renderStoryVideo } = await import("@/lib/render-story-video");
      const rendered = await renderStoryVideo({
        recording: familyIdForRun || trialTokenForRun ? undefined : recording,
        title,
        pages,
        format,
        edition,
        dedication,
        en: isEn,
        narrationMode,
        cachedAudioAssets: sharedAudioCache.get(audioKeyForRun),
        familyCharacterId: familyIdForRun,
        familyVoiceRevision: familyRevisionForRun,
        voiceSampleToken: trialTokenForRun,
        accessToken: familyIdForRun
          ? session?.access_token
          : undefined,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (runIdRef.current !== runId) {
            return;
          }
          setStatus(nextProgress.progress >= 0.5 ? "rendering" : "preparing");
          setProgress(nextProgress.progress);
          setProgressMessage(nextProgress.message);
        },
      });

      if (runIdRef.current !== runId) {
        return;
      }

      if (rendered.audioAssets.length > 0) {
        putBoundedCache(
          sharedAudioCache,
          audioKeyForRun,
          rendered.audioAssets,
          MAX_CACHED_AUDIO_SETS,
        );
      }
      // Restoring a completed video bypasses the audio authorization check.
      if (!familyIdForRun && !trialTokenForRun) putBoundedCache(
        renderedVideoCache,
        videoKeyForRun,
        { blob: rendered.blob, extension: rendered.extension },
        MAX_CACHED_VIDEOS,
      );
      lastRenderedModeCache.set(contentCacheKey, narrationMode);
      const nextVideoUrl = URL.createObjectURL(rendered.blob);
      replaceVideoUrl(nextVideoUrl);
      setVideoExtension(rendered.extension);
      setProgress(1);
      setProgressMessage(
        rendered.extension === "mp4"
          ? t("MP4 视频已生成。", "MP4 video is ready.")
          : t("当前浏览器已生成 WebM 视频。", "WebM video is ready in this browser."),
      );
      setStatus("complete");
      setVideoDialogOpen(true);
      trackA7sEvent("story_video_generated", {
        page_count: pages.length,
      });
    } catch (renderError) {
      if (runIdRef.current !== runId) {
        return;
      }

      if (
        renderError instanceof DOMException &&
        renderError.name === "AbortError"
      ) {
        setStatus("idle");
        setProgress(0);
        setProgressMessage(t("视频生成已取消。", "Video generation canceled."));
        return;
      }

      const message =
        renderError instanceof Error
          ? renderError.message
          : t("视频生成失败，请稍后重试。", "Video generation failed. Please try again.");
      if (trialTokenForRun && /已过期/.test(message)) {
        trial.markExpired();
        setFlipbookVoiceSource("narrator");
      }
      setStatus("error");
      setOfferStandardFallback(Boolean(trialTokenForRun || familyIdForRun));
      setError(message);
    } finally {
      if (runIdRef.current === runId) {
        abortControllerRef.current = null;
      }
    }
  }

  function handleCancel() {
    abortControllerRef.current?.abort();
  }

  function handleDownload() {
    if (!videoUrl) {
      return;
    }

    const link = document.createElement("a");
    link.href = videoUrl;
    link.download = createStoryVideoFilename(title, videoExtension);
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  const generateLabel = isBusy
    ? t("正在生成视频", "Generating video…")
    : status === "complete"
      ? t("重新生成绘本视频", "Regenerate video")
      : format === "flipbook"
        ? t("生成绘本视频", "Generate flipbook video")
        : t("生成绘本视频", "Generate video");

  const selectedOption = VIDEO_NARRATION_OPTIONS.find(
    (option) => option.mode === narrationMode,
  );
  const selectedNarrationLabel = isEn
    ? (selectedOption?.enLabel ?? "Chinese")
    : (selectedOption?.label ?? "中文");
  const selectedNarrationShortLabel = isEn
    ? (selectedOption?.enShortLabel ?? "ZH")
    : (selectedOption?.shortLabel ?? "中");
  const selectedNarrationIndex = Math.max(
    0,
    VIDEO_NARRATION_OPTIONS.findIndex(
      (option) => option.mode === narrationMode,
    ),
  );
  const focusLanguageOption = (index: number) => {
    const total = VIDEO_NARRATION_OPTIONS.length;
    languageOptionRefs.current[((index % total) + total) % total]?.focus();
  };
  const narrationPicker = (
    <div
      className="story-video-language-picker"
      ref={languageMenuRef}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        ref={languageTriggerRef}
        type="button"
        className="story-video-language-trigger"
        aria-label={
          isEn
            ? `Choose narration language, currently ${selectedNarrationLabel}`
            : `选择视频旁白语言，当前为${selectedNarrationLabel}`
        }
        aria-haspopup="listbox"
        aria-expanded={languageMenuOpen}
        disabled={isBusy}
        onClick={() => setLanguageMenuOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setLanguageMenuOpen(true);
          window.requestAnimationFrame(() => {
            focusLanguageOption(
              event.key === "ArrowUp"
                ? selectedNarrationIndex - 1
                : selectedNarrationIndex,
            );
          });
        }}
      >
        <span>{selectedNarrationShortLabel}</span>
      </button>

      {languageMenuOpen ? (
        <div
          className="story-video-language-popover"
          role="listbox"
          aria-label={t("选择视频旁白语言", "Choose video narration language")}
        >
          {VIDEO_NARRATION_OPTIONS.map((option, index) => {
            const selected = option.mode === narrationMode;
            return (
              <button
                key={option.mode}
                ref={(node) => {
                  languageOptionRefs.current[index] = node;
                }}
                type="button"
                className={`story-video-language-option ${
                  selected ? "story-video-language-option-selected" : ""
                }`}
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setNarrationMode(option.mode);
                  setLanguageMenuOpen(false);
                  window.requestAnimationFrame(() =>
                    languageTriggerRef.current?.focus(),
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    focusLanguageOption(index + 1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    focusLanguageOption(index - 1);
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    focusLanguageOption(0);
                  } else if (event.key === "End") {
                    event.preventDefault();
                    focusLanguageOption(VIDEO_NARRATION_OPTIONS.length - 1);
                  }
                }}
              >
                <span>{isEn ? option.enLabel : option.label}</span>
                {selected ? <Check aria-hidden="true" weight="bold" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );

  const generateButton = (
    <button
      type="button"
      className={`cta-btn story-video-generate-btn ${isBusy ? "story-video-generate-btn-busy" : ""}`}
      aria-label={generateLabel}
      title={compact ? generateLabel : undefined}
      disabled={
        disabled ||
        Boolean(readinessError) ||
        isBusy ||
        familyVoiceState === "checking" ||
        familyVoiceState === "error"
      }
      onClick={() => void handleGenerateVideo()}
    >
      {isBusy ? (
        <SpinnerGap aria-hidden="true" />
      ) : (
        <FilmSlate aria-hidden="true" />
      )}
      {compact ? null : <span>{generateLabel}</span>}
    </button>
  );

  const videoDialog =
    typeof document !== "undefined" && videoDialogOpen && videoUrl
      ? createPortal(
          <div
            className="share-dialog-backdrop story-video-dialog-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setVideoDialogOpen(false);
              }
            }}
          >
            <div
              ref={videoDialogRef}
              className={`share-dialog story-video-dialog ${
                format === "flipbook" ? "story-video-dialog-landscape" : ""
              }`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="story-video-dialog-title"
              aria-describedby="story-video-dialog-description"
            >
              <div className="share-dialog-header">
                <div>
                  <h3 id="story-video-dialog-title">
                    {t("绘本视频已生成", "Picture book video ready")}
                  </h3>
                  <p id="story-video-dialog-description">
                    {progressMessage}
                  </p>
                </div>
                <button
                  ref={videoCloseButtonRef}
                  type="button"
                  className="share-dialog-close"
                  aria-label={t("关闭视频预览", "Close video preview")}
                  onClick={() => setVideoDialogOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="share-dialog-body story-video-dialog-body">
                <video
                  ref={videoPreviewRef}
                  src={videoUrl}
                  poster={format === "flipbook" ? undefined : pages[0]?.imageUrl}
                  controls
                  playsInline
                  preload="metadata"
                  tabIndex={0}
                  aria-label={t("生成的绘本视频预览", "Generated picture book video preview")}
                />
              </div>
              <div className="share-dialog-actions story-video-dialog-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setVideoDialogOpen(false)}
                >
                  {t("关闭", "Close")}
                </button>
                <button
                  type="button"
                  className="cta-btn"
                  onClick={handleDownload}
                >
                  {isEn
                    ? `Download ${videoExtension.toUpperCase()}`
                    : `下载${videoExtension.toUpperCase()}`}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  if (format === "flipbook") {
    return (
      <>
        <div className={studio.form}>
          <p className={studio.hint}>
            {t(
              "按当前封面与排版生成 16:9 横屏 3D 翻书视频，封面朗读书名，每页读完自动翻页。",
              "Generates a 16:9 widescreen 3D flipbook video using your cover and layout, reading the title and turning pages automatically.",
            )}
          </p>
          <strong>{t("旁白语言", "Narration language")}</strong>
          <div
            className={studio.segment}
            role="group"
            aria-label={t("选择视频旁白语言", "Choose video narration language")}
          >
            {VIDEO_NARRATION_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                aria-pressed={narrationMode === option.mode}
                disabled={isBusy}
                onClick={() => setNarrationMode(option.mode)}
              >
                {isEn ? option.enLabel : option.label}
              </button>
            ))}
          </div>

          {narrationMode !== "none" &&
            (trial.enabled || availableFamilyVoices.length > 0 || userFamilyVoices.enabled) && (
            <>
              <strong>{t("朗读声音", "Reading voice")}</strong>
              <div
                className={studio.segment}
                role="group"
                aria-label={t("选择视频朗读声音", "Choose video reading voice")}
              >
                <button
                  type="button"
                  aria-pressed={flipbookVoiceSource === "narrator"}
                  disabled={isBusy}
                  onClick={() => {
                    setFlipbookVoiceSource("narrator");
                    setError(null);
                    setOfferStandardFallback(false);
                  }}
                >
                  {t("标准旁白", "Standard narrator")}
                </button>
                {availableFamilyVoices.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={flipbookVoiceSource === "family"}
                    disabled={isBusy}
                    onClick={() => {
                      setFlipbookVoiceSource("family");
                      setError(null);
                      setOfferStandardFallback(false);
                    }}
                  >
                    <UsersThree />
                    {t("家庭声音", "Family voice")}
                  </button>
                )}
                {(trial.enabled || (userFamilyVoices.enabled && availableFamilyVoices.length === 0)) && (
                  <button
                    type="button"
                    aria-pressed={flipbookVoiceSource === "trial"}
                    disabled={isBusy}
                    onClick={() => {
                      setError(null);
                      setOfferStandardFallback(false);
                      if (trial.sample) {
                        setFlipbookVoiceSource("trial");
                      } else {
                        setRecorderDefaultMode(userFamilyVoices.enabled ? "family" : "trial");
                        setTrialDialogOpen(true);
                      }
                    }}
                  >
                    <Microphone />
                    {trial.sample
                      ? t("临时克隆声音", "Temporary voice")
                      : userFamilyVoices.enabled
                        ? t("克隆声音", "Clone a voice")
                        : t("声音克隆（试用）", "Voice clone (Trial)")}
                  </button>
                )}
              </div>

              {flipbookVoiceSource === "family" && availableFamilyVoices.length > 0 && (
                <div className={studio.familyVoicePicker}>
                  <div className={studio.familyVoicePickerHead}>
                    <span>
                      <Waveform />
                      {t(
                        "选择家人声音（永久保存，所有绘本可用）",
                        "Choose a family voice (saved for all your books)",
                      )}
                    </span>
                    <a href="/me/characters" target="_blank" rel="noopener noreferrer">
                      {t("管理角色", "Manage voices")}
                      <ArrowRight />
                    </a>
                  </div>
                  <div
                    className={studio.familyChipRow}
                    role="group"
                    aria-label={t("选择家庭角色声音", "Choose family character voice")}
                  >
                    {availableFamilyVoices.map((item) => (
                      <button
                        key={item.characterId}
                        type="button"
                        disabled={isBusy}
                        aria-pressed={selectedFamilyVoice?.characterId === item.characterId}
                        onClick={() => setSelectedFamilyVoiceId(item.characterId)}
                      >
                        {item.displayName}
                        {item.relationship && item.relationship !== item.displayName ? (
                          <small>{item.relationship}</small>
                        ) : null}
                      </button>
                    ))}
                    {userFamilyVoices.enabled && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRecorderDefaultMode("family");
                          setTrialDialogOpen(true);
                        }}
                      >
                        <Plus />
                        {t("录新家庭声音", "Record new voice")}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {flipbookVoiceSource === "trial" && trial.sample && (
                <div className={studio.voiceSampleBar}>
                  <span>
                    <Waveform />
                    {isEn
                      ? `Temporary voice ready · ~${trial.remainingMinutes} min left`
                      : `临时克隆声音已就绪 · 约剩 ${trial.remainingMinutes} 分钟`}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setRecorderDefaultMode(userFamilyVoices.enabled ? "family" : "trial");
                      setTrialDialogOpen(true);
                    }}
                  >
                    {userFamilyVoices.enabled
                      ? t("重录 / 存为家庭声音", "Re-record / Save")
                      : t("重录 / 更换", "Re-record")}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={t("删除临时声音", "Delete temporary voice")}
                    onClick={async () => {
                      try {
                        await trial.clear();
                        setFlipbookVoiceSource("narrator");
                        setError(null);
                      } catch {
                        setError(
                          t(
                            "临时录音未删除，请重试。",
                            "Couldn't delete temporary recording. Please try again.",
                          ),
                        );
                      }
                    }}
                  >
                    <Trash />
                  </button>
                </div>
              )}
            </>
          )}

          {readinessError ? (
            <p className={studio.hint}>
              {t("插图完成后即可生成视频。", "Video unlocks once all illustrations finish.")}
            </p>
          ) : null}

          {userFamilyVoices.error ? (
            <div className={studio.fallbackRow}>
              <p className={studio.warning} role="alert">
                {userFamilyVoices.error}
              </p>
              <button
                type="button"
                className={studio.textButton}
                onClick={() => void userFamilyVoices.refresh()}
              >
                {t("重试", "Retry")}
              </button>
            </div>
          ) : null}

          {familyVoiceState === "error" ? (
            <div className="tool-error" role="alert">
              <span>
                {familyVoiceError ||
                  t("家庭声音状态读取失败，请重试。", "Couldn't load family voice status. Please retry.")}
              </span>{" "}
              <button
                type="button"
                onClick={() => setFamilyVoiceRetryKey((value) => value + 1)}
              >
                {t("重试", "Retry")}
              </button>
            </div>
          ) : null}

          {status === "preparing" || status === "rendering" ? (
            <div className="story-video-progress" role="status" aria-live="polite">
              <div className="story-video-progress-copy">
                <strong>{progressMessage}</strong>
                <span>{Math.round(progress * 100)}%</span>
              </div>
              <progress max={100} value={Math.round(progress * 100)} />
            </div>
          ) : null}

          {error ? (
            <div className={studio.fallbackRow}>
              <p className={studio.warning} role="alert">
                {error}
              </p>
              {offerStandardFallback ? (
                <button
                  type="button"
                  className={studio.textButton}
                  onClick={() => {
                    setFlipbookVoiceSource("narrator");
                    void handleGenerateVideo(true);
                  }}
                >
                  {t("切回标准旁白重试", "Switch to standard narrator & retry")}
                </button>
              ) : null}
            </div>
          ) : null}

          {status === "complete" && videoUrl ? (
            <div className="share-ready-row story-video-ready-row">
              <div className="story-video-ready-copy" role="status" aria-live="polite">
                <strong>{t("视频已准备好", "Video is ready")}</strong>
                <span>
                  {t(
                    "可在预览窗播放或直接下载 MP4。",
                    "Play in the preview dialog or download directly.",
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setVideoDialogOpen(true)}
              >
                {t("预览视频", "Preview video")}
              </button>
              <button
                type="button"
                className={studio.primary}
                onClick={handleDownload}
              >
                {isEn
                  ? `Download ${videoExtension.toUpperCase()}`
                  : `下载${videoExtension.toUpperCase()}`}
              </button>
            </div>
          ) : null}
        </div>
        <footer className={studio.dialogActions}>
          {isBusy ? (
            <button type="button" onClick={handleCancel}>
              {t("取消生成", "Cancel")}
            </button>
          ) : null}
          <button
            type="button"
            className={studio.primary}
            disabled={
              disabled ||
              Boolean(readinessError) ||
              isBusy ||
              familyVoiceState === "checking" ||
              familyVoiceState === "error"
            }
            onClick={() => void handleGenerateVideo()}
          >
            {isBusy ? (
              <SpinnerGap aria-hidden="true" className={studio.spin} />
            ) : (
              <FilmSlate aria-hidden="true" weight="duotone" />
            )}
            <span>{generateLabel}</span>
          </button>
        </footer>
        {videoDialog}
        {trialDialogOpen ? (
          <TrialVoiceDialog
            en={isEn}
            tone={tone}
            defaultSaveMode={recorderDefaultMode}
            onClose={() => setTrialDialogOpen(false)}
            onReady={() => {
              setTrialDialogOpen(false);
              setFlipbookVoiceSource("trial");
              setError(null);
              setOfferStandardFallback(false);
            }}
            onFamilyVoiceReady={(saved) => {
              setTrialDialogOpen(false);
              setJustSavedFamilyVoice(saved);
              setSelectedFamilyVoiceId(saved.characterId);
              setFlipbookVoiceSource("family");
              setError(null);
              setOfferStandardFallback(false);
              void userFamilyVoices.refresh();
            }}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <div
        className={`tool-panel story-video-panel ${
          compact ? "story-video-panel-compact" : ""
        }`}
      >
        <div className="story-video-copy">
          <h3 className="section-accent-title">{t("绘本视频", "Story Video")}</h3>
          <p>
            {compact
              ? t(
                  "将当前插图、字幕和旁白合成为适合手机分享的竖屏视频。",
                  "Combine illustrations, captions, and narration into a vertical video for easy mobile sharing.",
                )
              : t(
                  "将当前插图、字幕和旁白合成为 720 × 1280 竖屏视频，适合手机分享。",
                  "Combine illustrations, captions, and narration into a 720 × 1280 vertical video for sharing.",
                )}
          </p>
        </div>

        <div className="story-video-toolbar">
          {compact ? narrationPicker : generateButton}
          {compact ? generateButton : narrationPicker}

          {isBusy ? (
            <button
              type="button"
              className={`secondary-btn ${
                compact ? "story-video-cancel-btn" : ""
              }`}
              aria-label={compact ? t("取消生成视频", "Cancel video generation") : undefined}
              title={compact ? t("取消生成视频", "Cancel video generation") : undefined}
              onClick={handleCancel}
            >
              {compact ? <X aria-hidden="true" /> : t("取消", "Cancel")}
            </button>
          ) : null}
        </div>

        {readinessError ? (
          <p className="tool-meta story-video-hint">
            {t("插图完成后即可生成视频。", "Video unlocks once all illustrations finish.")}
          </p>
        ) : null}

        {familyVoiceState === "error" ? (
          <div className="tool-error" role="alert">
            <span>
              {familyVoiceError ||
                t("家庭声音状态读取失败，请重试。", "Couldn't load family voice status. Please retry.")}
            </span>{" "}
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setFamilyVoiceRetryKey((value) => value + 1)}
            >
              {t("重试", "Retry")}
            </button>
          </div>
        ) : null}

        {isBusy ? (
          <div
            className="story-video-progress"
            role="status"
            aria-live="polite"
          >
            <div className="story-video-progress-copy">
              <span>{progressMessage}</span>
              <strong>{Math.round(progress * 100)}%</strong>
            </div>
            <progress max={1} value={progress} aria-label={progressMessage} />
          </div>
        ) : null}

        {error ? (
          <div className="tool-error" role="alert">
            {error}
          </div>
        ) : null}

        {videoUrl ? (
          <div className="share-ready-row story-video-ready-row">
            <div
              className="story-video-ready-copy"
              role="status"
              aria-live="polite"
            >
              <strong>{t("视频已生成", "Video ready")}</strong>
              <span>{progressMessage}</span>
            </div>
            <button
              type="button"
              className="secondary-btn share-open-btn"
              onClick={() => setVideoDialogOpen(true)}
            >
              {t("查看视频", "Preview video")}
            </button>
          </div>
        ) : null}
      </div>
      {videoDialog}
    </>
  );
}

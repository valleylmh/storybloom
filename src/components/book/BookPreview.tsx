"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpenText, CalendarDots, CheckCircle, DownloadSimple, FilmSlate,
  ImagesSquare,
  MagicWand,
  ShareNetwork,
  SpinnerGap,
} from "@phosphor-icons/react";
import StudioDialog from "./StudioDialog";
import studio from "./StoryWorkbench.module.css";
import SampleStoryImage from "@/components/book/SampleStoryImage";
import NarrationToolbar from "@/components/book/NarrationToolbar";
import LibraryBookExperience from "@/components/library/LibraryBookExperience";
import ShareLinkPanel from "@/components/book/ShareLinkPanel";
import SocialShareDialog, {
  type SocialSharePreviewPage,
} from "@/components/book/SocialShareDialog";
import StoryVideoPanel from "@/components/video/StoryVideoPanel";
import { createZipBlob } from "@/lib/client-zip";
import { createPageNarration, defaultNarrationMode, openingPages } from "@/lib/reader/page-narration";
import { normalizeEdition } from "@/lib/story-edition";
import { downloadAlbum } from "@/lib/story-edition-canvas";
import {
  createBilingualStoryText,
  createImage,
  createSocialShareFiles,
  downloadBlob,
  drawWrappedText,
  roundedRect,
  sanitizeFileName,
  wrapText,
} from "@/lib/social-share";
import {
  getImageStartedAtMs,
  getInitialIllustrationAction,
  INTERRUPTED_ILLUSTRATION_ERROR,
  UNCONFIRMED_ILLUSTRATION_ERROR,
  isWaitingImagePage,
  summarizeIllustrationProgress,
} from "@/lib/illustration-request-policy";
import { getLiveIllustrationConcurrency, nextIllustrations } from "@/lib/illustration-client-concurrency";
import {
  applyPageChange,
  candidateKey,
  editRequest,
  getCandidateImage,
  localSetting,
  openWorkbench,
} from "@/lib/workbench-client";
import { canSaveRecord } from "@/lib/sync/account-ownership";
import StoryWorkbench, { type WorkspaceControls } from "./StoryWorkbench";
import {
  IllustrationRequestError,
  pollIllustrationPage,
  fetchIllustrationApi,
  requestIllustrationPage,
} from "@/lib/illustration-client-request";
import type {
  GenerateResponse,
  SampleImageAssets,
  SampleImageModel,
  StoryPage,
} from "@/types";
import { createStoryContinuationDraft } from "@/lib/story-continuation-drafts";

const SAMPLE_IMAGE_MODELS: Array<{ id: SampleImageModel; label: string }> = [
  { id: "gpt-image-2", label: "GPT-Image-2" },
  { id: "nano-banana", label: "Nano Banana" },
];
const SAMPLE_IMAGE_MODEL_IDS = SAMPLE_IMAGE_MODELS.map((model) => model.id);

const ILLUSTRATION_CLOCK_INTERVAL_MS = 5000;
const AUTOMATIC_ILLUSTRATION_RETRY_DELAY_MS = 3000;
const STORY_VIDEO_ENABLED =
  process.env.NEXT_PUBLIC_STORY_VIDEO_ENABLED !== "0";

interface Props {
  workspace?: WorkspaceControls;
  prefetchNarration?: boolean;
  result: GenerateResponse;
  onBack: () => void;
  variant?: "own" | "sample" | "custom";
  backLabel?: string;
  onResultUpdate?: (result: GenerateResponse) => void;
  waitingLibrary?: ReactNode;
}

function getPageLabel(page: StoryPage) {
  return `Page ${page.page}`;
}

function createSampleImageAssets(
  bookId: string,
  pageNumber: number,
): SampleImageAssets {
  return {
    placeholder: `/sample-books/${bookId}-${pageNumber}.svg`,
    variants: Object.fromEntries(
      SAMPLE_IMAGE_MODEL_IDS.map((model) => [
        model,
        `/sample-books/${model}/${bookId}/${pageNumber}.webp`,
      ]),
    ) as Record<SampleImageModel, string>,
  };
}

function getSampleBookId(result: GenerateResponse) {
  if (result.storyId.startsWith("sample-")) {
    return result.storyId.slice("sample-".length);
  }

  const firstImageUrl = result.pages[0]?.imageUrl || "";
  const match = firstImageUrl.match(
    /\/sample-books\/(?:[^/]+\/)?([^/.]+?)(?:\/\d+|-1)\.(?:webp|svg)$/,
  );

  return match?.[1] || null;
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 1) return "不到 1 秒";
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分钟`;
}

function restorePendingIllustrations(pages: StoryPage[]): StoryPage[] {
  const startedAt = new Date().toISOString();
  return pages.map((page) =>
    page.imageStatus === "failed" && getInitialIllustrationAction(page) === "resume"
      ? {
          ...page,
          imageStatus: "pending",
          imageError: undefined,
          imageStartedAt: page.imageStartedAt || startedAt,
        }
      : page,
  );
}

export default function BookPreview({
  prefetchNarration = false,
  workspace,
  result,
  onBack,
  variant = "own",
  backLabel,
  onResultUpdate,
  waitingLibrary,
}: Props) {
  const [pages, setPages] = useState(() =>
    restorePendingIllustrations(result.pages),
  );
  const [tool, setTool] = useState<"more" | "share" | "reader" | "video" | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const en = workspace?.locale === "en";
  const t = (zh: string, english: string) => en ? english : zh;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [shareStatus, setShareStatus] = useState<"idle" | "rendering">("idle");
  const [pdfPage, setPdfPage] = useState(0);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareImageUrl, setShareImageUrl] = useState<string | null>(null);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [socialShareStatus, setSocialShareStatus] = useState<
    "idle" | "rendering" | "packing"
  >("idle");
  const [socialShareDialogOpen, setSocialShareDialogOpen] = useState(false);
  const [socialSharePreviewPages, setSocialSharePreviewPages] = useState<
    SocialSharePreviewPage[]
  >([]);
  const [retryingPages, setRetryingPages] = useState<number[]>([]);
  const [activeImageActionsPage, setActiveImageActionsPage] = useState<
    number | null
  >(null);
  const [activeSampleImageModel, setActiveSampleImageModel] =
    useState<SampleImageModel>("gpt-image-2");
  const mountedRef = useRef(false);
  const activeStoryIdRef = useRef(result.storyId);
  const redrawRef = useRef<(page: number) => void>(null);
  const [held, setHeld] = useState(new Set<number>());
  const pauseRequested = useRef(false);
  pauseRequested.current = !!workspace?.paused;
  const [queueTick, setQueueTick] = useState(0);
  const activeImageRequestsRef = useRef(new Set<number>());
  const explicitArtwork = useRef(new Map<number, { run: () => Promise<void>; cancel: () => void }>());
  const enqueueArtwork = useCallback((page: number, job: () => Promise<string>) =>
    new Promise<string>((resolve, reject) => {
      explicitArtwork.current.get(page)?.cancel();
      explicitArtwork.current.set(page, {
        run: async () => {
          try { resolve(await job()); }
          catch (error) { reject(error); }
        },
        cancel: () => reject(new Error("绘本已切换。")),
      });
      setQueueTick(value => value + 1);
    }), []);
  const onResultUpdateRef = useRef(onResultUpdate);
  const resultRef = useRef(result);
  resultRef.current = result;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  // Only newly created, finalized text is eligible. Image updates, history
  // views and opening a sample must not trigger speculative synthesis.
  useEffect(() => {
    if (!prefetchNarration || !openingPages || variant !== "own") return;
    const book = resultRef.current;
    const controller = new AbortController();
    const narration = createPageNarration({
      storyId: book.storyId,
      pages: book.pages,
      mode: defaultNarrationMode(book.input.language),
      signal: controller.signal,
    });
    narration.warm();
    return () => controller.abort();
  }, [prefetchNarration, result.storyId, variant]);

  const workbenchRecoverySessionRef = useRef<Promise<string> | null>(null);
  const lastPublishedPagesRef = useRef<StoryPage[] | null>(null);
  const socialShareFilesRef = useRef<File[] | null>(null);
  const socialSharePreviewUrlsRef = useRef<string[]>([]);
  const socialShareSourceKeyRef = useRef("");
  const isSamplePreview = variant === "sample";
  const isCustomPreview = variant === "custom";
  const sourceLibraryHref = /^[a-z0-9-]+\/[a-z0-9-]+$/.test(
    result.input.sourceLibraryBookId || "",
  )
    ? `/library/${result.input.sourceLibraryBookId}`
    : null;
  const canRegenerateImages = !isSamplePreview && !isCustomPreview;
  const sampleBookId = useMemo(() => getSampleBookId(result), [result]);
  const socialShareBilingualText = useMemo(
    () => createBilingualStoryText(result.coverTitle, pages),
    [pages, result.coverTitle],
  );

  function getSamplePageImage(page: StoryPage) {
    if (sampleBookId) {
      return createSampleImageAssets(sampleBookId, page.page);
    }

    return page.sampleImage ?? null;
  }

  function revokeSocialSharePreviewUrls() {
    socialSharePreviewUrlsRef.current.forEach((url) => {
      URL.revokeObjectURL(url);
    });
    socialSharePreviewUrlsRef.current = [];
  }

  function clearSocialSharePreview() {
    revokeSocialSharePreviewUrls();
    socialShareFilesRef.current = null;
    socialShareSourceKeyRef.current = "";
    setSocialSharePreviewPages([]);
    setSocialShareDialogOpen(false);
  }

  function handleContinueWithCharacter() {
    const draft = createStoryContinuationDraft({ ...result, pages });
    if (!draft) return;
    window.location.href = `/?mode=minimal&continue=${encodeURIComponent(
      result.storyId,
    )}#story-creation`;
  }

  function getSocialShareSourceKey() {
    return [
      result.storyId,
      result.coverTitle,
      ...pages.map((page) =>
        [
          page.page,
          page.imageCompletedAt || "",
          page.imageUrl?.length || 0,
          page.zhText,
          page.enText,
        ].join(":"),
      ),
    ].join("|");
  }

  useEffect(() => {
    onResultUpdateRef.current = onResultUpdate;
  }, [onResultUpdate]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const task of explicitArtwork.current.values()) task.cancel();
      explicitArtwork.current.clear();
      socialSharePreviewUrlsRef.current.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    };
  }, []);

  function shouldUseTapImageActions() {
    return (
      typeof window !== "undefined" &&
      window.matchMedia("(hover: none), (pointer: coarse)").matches
    );
  }

  const resolveIllustrationPage = useCallback(
    async (page: StoryPage, action: "start" | "resume" | "retry") => {
      const requests = activeImageRequestsRef.current;
      if (requests.has(page.page)) return;
      requests.add(page.page);

      const isActive = () =>
        mountedRef.current && activeImageRequestsRef.current === requests;
      function replacePageInState(updatedPage: StoryPage) {
        setPages((current) =>
          current.map((item) =>
            item.page === updatedPage.page && (updatedPage.editRevision ?? 0) >= (item.editRevision ?? 0)
              ? { ...updatedPage, previousText: item.previousText, previousImage: item.previousImage } : item,
          ),
        );
      }

      const input = {
        storyId: result.storyId,
        page,
        onPending: replacePageInState,
        isActive,
      };

      if (action !== "resume") {
        replacePageInState({
          ...page,
          imageStatus: "pending",
          imageError: undefined,
          imageStartedAt: new Date().toISOString(),
          imageAttemptId: undefined,
          imageDurableJob: undefined,
          imageJobId: undefined,
          imageCompletedAt: undefined,
          imageDurationMs: undefined,
          imageQuality: undefined,
        });
      }

      try {
        let outcome =
          action === "resume"
            ? await pollIllustrationPage(input)
            : await requestIllustrationPage({
                ...input,
                useFreeFallback: action === "retry",
              });

        if (!isActive()) return;
        if (
          action === "start" &&
          !outcome.recovered &&
          outcome.page.imageStatus === "failed" &&
          outcome.page.imageError !== INTERRUPTED_ILLUSTRATION_ERROR &&
          outcome.page.imageError !== UNCONFIRMED_ILLUSTRATION_ERROR
        ) {
          await new Promise<void>((resolve) =>
            setTimeout(resolve, AUTOMATIC_ILLUSTRATION_RETRY_DELAY_MS),
          );
          if (!isActive()) return;
          if (pauseRequested.current) {
            replacePageInState(outcome.page);
            return;
          }
          outcome = await requestIllustrationPage({
            ...input,
            page: outcome.page,
            useFreeFallback: true,
          });
        }
        if (isActive() && outcome.page.imageStatus === "demo") {
          throw new Error("插图服务暂未返回成品，请稍后重试。");
        }
        if (isActive()) replacePageInState(outcome.page);
      } catch (error) {
        if (!isActive()) return;
        if (
          error instanceof IllustrationRequestError &&
          error.status === 404 &&
          variant === "own" &&
          canSaveRecord("story", result.storyId)
        ) {
          try {
            const sessionPromise =
              workbenchRecoverySessionRef.current ??
              (workbenchRecoverySessionRef.current = openWorkbench({
                ...resultRef.current,
                pages: pagesRef.current,
              }).finally(() => {
                if (workbenchRecoverySessionRef.current === sessionPromise) {
                  workbenchRecoverySessionRef.current = null;
                }
              }));
            const sessionId = await sessionPromise;
            if (!isActive()) return;
            const { candidateId, revision } = await editRequest<{
              candidateId: string;
              revision: number;
            }>("pages/" + page.page + "/redraw", {
              sessionId,
              revision: page.editRevision ?? 0,
              direction: "",
            });
            if (!isActive()) return;
            await getCandidateImage(
              { candidateId, revision, sessionId, page: page.page },
              false,
              isActive,
            );
            if (!isActive()) return;
            const applied = await applyPageChange(sessionId, page, {
              kind: "image",
              candidateId,
            });
            if (isActive()) replacePageInState(applied);
            return;
          } catch (recoveryError) {
            if (!isActive()) return;
            error = recoveryError;
          }
        }
        setPages((current) =>
          current.map((item) =>
            item.page === page.page
              ? {
                  ...item,
                  imageStatus: "failed",
                  imageError:
                    error instanceof Error ? error.message : "插图生成失败。",
                }
              : item,
          ),
        );
      } finally {
        requests.delete(page.page);
        if (isActive()) setQueueTick(value => value + 1);
      }
    },
    [result.storyId, variant],
  );

  useEffect(() => {
    if (activeStoryIdRef.current === result.storyId) return;

    activeStoryIdRef.current = result.storyId;
    workbenchRecoverySessionRef.current = null;
    setHeld(new Set());
    for (const task of explicitArtwork.current.values()) task.cancel();
    explicitArtwork.current.clear();
    activeImageRequestsRef.current = new Set();
    setRetryingPages([]);
    setPages(restorePendingIllustrations(result.pages));
    setNowMs(Date.now());
    setShareError(null);
    setShareImageUrl(null);
    setShareDialogOpen(false);
    clearSocialSharePreview();
    setSocialShareStatus("idle");
    setActiveImageActionsPage(null);
  }, [result.storyId]);

  const shareDialogRef = useRef<HTMLDivElement>(null);
  const hasPendingImagesWithStart = pages.some(
    (page) => isWaitingImagePage(page) && Boolean(page.imageStartedAt),
  );

  useEffect(() => {
    if (!hasPendingImagesWithStart) {
      return;
    }

    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, ILLUSTRATION_CLOCK_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [hasPendingImagesWithStart]);

  useEffect(() => {
    if (!shareDialogOpen) {
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const raf = requestAnimationFrame(() => {
      shareDialogRef.current?.scrollIntoView({
        block: "center",
        behavior: "smooth",
      });
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShareDialogOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      cancelAnimationFrame(raf);
    };
  }, [shareDialogOpen]);

  function handleDownloadShareImage() {
    if (!shareImageUrl) {
      return;
    }

    const link = document.createElement("a");
    link.href = shareImageUrl;
    link.download = `storybloom-${result.storyId}.png`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function getOrCreateSocialShareFiles() {
    const sourceKey = getSocialShareSourceKey();
    if (
      socialShareFilesRef.current &&
      socialShareSourceKeyRef.current === sourceKey
    ) {
      return socialShareFilesRef.current;
    }

    if (!allImagesReady) {
      throw new Error("还有页面缺少插图，暂时无法生成社交分享包。");
    }

    const storyId = result.storyId;
    const files = await createSocialShareFiles(
      result.coverTitle,
      pages,
      socialShareBilingualText,
    );
    if (activeStoryIdRef.current !== storyId) {
      throw new Error("绘本已切换，请重新打开分享预览。");
    }

    const imageFiles = files.filter((file) =>
      file.name.startsWith("images/page-"),
    );
    if (imageFiles.length !== pages.length) {
      throw new Error("社交分享图片没有生成完整，请重试。");
    }

    revokeSocialSharePreviewUrls();
    const previewUrls = imageFiles.map((file) => URL.createObjectURL(file));
    socialSharePreviewUrlsRef.current = previewUrls;
    socialShareFilesRef.current = files;
    socialShareSourceKeyRef.current = sourceKey;
    setSocialSharePreviewPages(
      pages.map((page, index) => ({
        page: page.page,
        imageUrl: previewUrls[index],
      })),
    );
    return files;
  }

  async function handleOpenSocialSharePreview() {
    setSocialShareStatus("rendering");
    setShareError(null);
    try {
      await getOrCreateSocialShareFiles();
      setSocialShareDialogOpen(true);
    } catch (error) {
      setShareError(
        error instanceof Error ? error.message : "社交分享预览生成失败。",
      );
    } finally {
      setSocialShareStatus("idle");
    }
  }

  async function handleDownloadSocialPack() {
    setSocialShareStatus("packing");
    setShareError(null);
    try {
      const files = await getOrCreateSocialShareFiles();
      const zip = await createZipBlob(
        files.map((file) => ({ name: file.name, data: file })),
      );
      downloadBlob(
        zip,
        `storybloom-${sanitizeFileName(result.coverTitle)}-social.zip`,
      );
    } catch (error) {
      setShareError(
        error instanceof Error ? error.message : "社交分享包生成失败。",
      );
    } finally {
      setSocialShareStatus("idle");
    }
  }

  const waitingReference = pages.find(page => page.referencePendingUntil);
  useEffect(() => {
    if (!canRegenerateImages || !waitingReference) return;
    let stopped = false;
    let timeout: ReturnType<typeof setTimeout>;
    const check = async () => {
      const response = await fetchIllustrationApi(
        "/api/illustration?storyId=" + encodeURIComponent(result.storyId) + "&page=" + waitingReference.page,
        { cache: "no-store" },
      );
      if (stopped) return;
      if ((response?.ok && response.data?.page && !response.data.page.referencePendingUntil) ||
          Date.now() >= waitingReference.referencePendingUntil!) {
        setPages(current => current.map(p => p.referencePendingUntil ? { ...p, referencePendingUntil: undefined } : p));
      } else timeout = setTimeout(check, 2000);
    };
    timeout = setTimeout(check, 700);
    return () => { stopped = true; clearTimeout(timeout); };
  }, [canRegenerateImages, result.storyId, waitingReference]);

  useEffect(() => {
    if (!canRegenerateImages) return;
    const active = activeImageRequestsRef.current;
    // Explicit redraws share slots with automatic art, even when paused.
    // The old page remains readable and never becomes the candidate job.
    const limit = getLiveIllustrationConcurrency(pages);
    for (const [number, task] of explicitArtwork.current) {
      if (active.size >= limit) break;
      if (active.has(number)) continue;
      const target = pages[number - 1];
      if (!target) {
        explicitArtwork.current.delete(number);
        task.cancel();
        continue;
      }
      const route = target.imagePlannedProvider || target.imageProvider;
      if ((limit === 4 || route === "cpa") &&
          pages.some(p => active.has(p.page) && (p.imagePlannedProvider || p.imageProvider) === route)) continue;
      explicitArtwork.current.delete(number);
      active.add(number);
      void task.run().finally(() => {
        active.delete(number);
        if (mountedRef.current && active === activeImageRequestsRef.current) setQueueTick(value => value + 1);
      });
    }
    const blocked = new Set(held);
    for (const p of pages) {
      if (localSetting(candidateKey(result.storyId, p.page))) blocked.add(p.page);
    }
    const next = nextIllustrations(pages, active, workspace?.selected ?? 1, !!workspace?.paused, blocked);
    for (const page of next) {
      const action = getInitialIllustrationAction(page);
      if (action !== "wait") void resolveIllustrationPage(page, action);
    }
  }, [canRegenerateImages, pages, workspace?.selected, workspace?.paused, held, queueTick, resolveIllustrationPage, result.storyId]);

  const illustrationProgress = useMemo(
    () => summarizeIllustrationProgress(pages),
    [pages],
  );

  const allImagesReady = useMemo(
    () =>
      illustrationProgress.total === result.totalPages &&
      illustrationProgress.status === "ready",
    [illustrationProgress, result.totalPages],
  );
  const hasDemoImages = pages.some((page) => page.imageStatus === "demo");
  const hasPendingImages = illustrationProgress.pending > 0;
  const retryablePageNumbers = useMemo(
    () =>
      pages
        .filter(
          (page) =>
            page.imageStatus === "failed" &&
            getInitialIllustrationAction(page) === "wait",
        )
        .map((page) => page.page),
    [pages],
  );
  const oldestPendingImageStartedAtMs = useMemo(() => {
    const startedAtValues = pages
      .filter((page) => isWaitingImagePage(page))
      .map(getImageStartedAtMs)
      .filter((value): value is number => value !== null);
    return startedAtValues.length > 0 ? Math.min(...startedAtValues) : null;
  }, [pages]);
  const pendingElapsedLabel =
    oldestPendingImageStartedAtMs === null
      ? null
      : `已等待 ${formatElapsed(nowMs - oldestPendingImageStartedAtMs)}`;
  const illustrationQualitySummary = useMemo(() => {
    if (!allImagesReady) return null;
    const checkedPages = pages.filter(
      (page) =>
        page.imageStatus === "complete" &&
        page.imageQuality &&
        page.imageQuality.status !== "demo",
    );
    if (checkedPages.length === 0) return null;
    const warningPages = checkedPages.filter(
      (page) => page.imageQuality?.status === "warning",
    ).length;
    return {
      checked: checkedPages.length,
      warning: warningPages,
      total: pages.length,
    };
  }, [allImagesReady, pages]);

  useEffect(() => {
    if (variant !== "own") return;

    const title =
      illustrationProgress.status === "ready"
        ? "绘本好了 · StoryBloom"
        : illustrationProgress.status === "partially_failed"
          ? "绘本需修复 · StoryBloom"
          : "故事已完成 · 插图生成中 · StoryBloom";
    const timeoutId = window.setTimeout(() => {
      document.title = title;
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [illustrationProgress.status, variant]);

  useEffect(() => {
    if (!canRegenerateImages || !onResultUpdateRef.current) {
      return;
    }

    const last = lastPublishedPagesRef.current;
    if (last === pages) return;
    lastPublishedPagesRef.current = pages;
    // Page updates are immutable. Do not serialize all eight image data URLs
    // just to notice one text edit, or save identical polling responses.
    if (!last && pages.every((p, i) => result.pages[i] === p)) return;
    if (last && last.length === pages.length && pages.every((p, i) => {
      const previous = last[i];
      return previous === p || (previous.editRevision === p.editRevision &&
        previous.referencePendingUntil === p.referencePendingUntil &&
        previous.imageStatus === p.imageStatus && previous.imageUrl === p.imageUrl &&
        previous.imageAttemptId === p.imageAttemptId && previous.imageError === p.imageError &&
        previous.imageJobId === p.imageJobId && previous.imageStartedAt === p.imageStartedAt &&
        previous.imageRequestCount === p.imageRequestCount && previous.imageCompletedAt === p.imageCompletedAt &&
        previous.zhText === p.zhText && previous.enText === p.enText);
    })) return;
    onResultUpdateRef.current({
      ...result,
      ...(pages.some(page => page.editRevision) ? { narrationAudio: undefined } : {}),
      pages,
      totalPages: pages.length,
      imagesPending: hasPendingImages,
    });
  }, [hasPendingImages, canRegenerateImages, pages, result]);

  async function handleAlbumDownload() {
    setPdfPage(1);
    setShareError(null);
    try {
      const edition = normalizeEdition(result.edition, result.input.dedication, pages.length);
      await downloadAlbum({ coverTitle: result.coverTitle, pages, edition }, en, setPdfPage);
    } catch (error) {
      setShareError(error instanceof Error ? error.message : t("导出失败，请重试。", "Export failed. Please retry."));
    } finally {
      setPdfPage(0);
    }
  }

  async function handleRetryPage(pageNumber: number) {
    const requests = activeImageRequestsRef.current;
    const page = pages.find((item) => item.page === pageNumber);
    if (
      activeStoryIdRef.current !== result.storyId ||
      !page ||
      requests.has(pageNumber) ||
      (page.imageStatus !== "failed" && page.imageStatus !== "complete") ||
      getInitialIllustrationAction(page) === "resume"
    ) {
      return;
    }

    setActiveImageActionsPage(null);
    setRetryingPages((current) => [...current, pageNumber]);
    try {
      await resolveIllustrationPage(page, "retry");
    } finally {
      if (mountedRef.current && activeImageRequestsRef.current === requests) {
        setRetryingPages((current) =>
          current.filter((number) => number !== pageNumber),
        );
      }
    }
  }

  async function handleRetryAllPages() {
    const requests = activeImageRequestsRef.current;
    for (const pageNumber of retryablePageNumbers) {
      if (!mountedRef.current || activeImageRequestsRef.current !== requests) {
        return;
      }
      await handleRetryPage(pageNumber);
    }
  }

  async function handleShareImage() {
    if (!allImagesReady) {
      setShareError("还有页面缺少插图，暂时无法生成分享图。");
      return;
    }

    setShareStatus("rendering");
    setShareError(null);

    try {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("当前浏览器不支持 Canvas。");
      }

      const width = 1080;
      const padding = 48;
      const gap = 24;
      const columns = 2;
      const cardWidth = (width - padding * 2 - gap) / columns;
      const imageSize = cardWidth;
      const cardPadding = 24;
      const textWidth = cardWidth - cardPadding * 2;
      const loadedImages = await Promise.all(
        pages.map((page) =>
          page.imageUrl ? createImage(page.imageUrl) : null,
        ),
      );

      ctx.font = "700 28px Microsoft YaHei, sans-serif";
      const layouts = pages.map((page) => {
        ctx.font = "700 28px Microsoft YaHei, sans-serif";
        const zhLines = page.zhText
          ? wrapText(ctx, page.zhText, textWidth)
          : [];
        ctx.font = "400 23px Arial, sans-serif";
        const enLines = page.enText
          ? wrapText(ctx, page.enText, textWidth)
          : [];
        const textHeight =
          cardPadding * 2 +
          zhLines.slice(0, 2).length * 38 +
          enLines.slice(0, 3).length * 32 +
          16;
        return {
          zhLines,
          enLines,
          height: imageSize + Math.max(150, textHeight),
        };
      });

      const headerHeight = 210;
      const rowHeights = Array.from(
        { length: Math.ceil(pages.length / columns) },
        (_, rowIndex) => {
          const first = layouts[rowIndex * columns]?.height || 0;
          const second = layouts[rowIndex * columns + 1]?.height || 0;
          return Math.max(first, second);
        },
      );
      const height =
        headerHeight +
        rowHeights.reduce((sum, rowHeight) => sum + rowHeight + gap, 0) +
        padding;

      canvas.width = width;
      canvas.height = height;

      ctx.fillStyle = "#f7efe6";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#2f241d";
      ctx.font = "800 54px Microsoft YaHei, sans-serif";
      ctx.fillText(result.coverTitle, padding, 86);
      ctx.fillStyle = "#736156";
      ctx.font = "400 28px Microsoft YaHei, sans-serif";
      ctx.fillText("StoryBloom · AI 儿童绘本", padding, 132);
      ctx.fillText(hasDemoImages ? "本地演示图" : "真实插图版本", padding, 172);

      pages.forEach((page, index) => {
        const layout = layouts[index];
        const image = loadedImages[index];
        const row = Math.floor(index / columns);
        const column = index % columns;
        const cardX = padding + column * (cardWidth + gap);
        const cardY =
          headerHeight +
          rowHeights
            .slice(0, row)
            .reduce((sum, rowHeight) => sum + rowHeight + gap, 0);

        roundedRect(ctx, cardX, cardY, cardWidth, rowHeights[row], 24);
        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.fill();

        if (image) {
          roundedRect(ctx, cardX, cardY, imageSize, imageSize, 24);
          ctx.save();
          ctx.clip();
          ctx.drawImage(image, cardX, cardY, imageSize, imageSize);
          ctx.restore();
        }

        let textY = cardY + imageSize + cardPadding + 10;
        const textX = cardX + cardPadding;
        if (layout.zhLines.length > 0) {
          ctx.fillStyle = "#2f241d";
          ctx.font = "700 28px Microsoft YaHei, sans-serif";
          textY =
            drawWrappedText(ctx, layout.zhLines, textX, textY, 38, 2) + 18;
        }

        if (layout.enLines.length > 0) {
          ctx.fillStyle = "#736156";
          ctx.font = "400 23px Arial, sans-serif";
          drawWrappedText(ctx, layout.enLines, textX, textY, 32, 3);
        }
      });

      loadedImages.forEach((image) => image?.cleanupObjectUrl?.());

      const dataUrl = canvas.toDataURL("image/png");
      if (!dataUrl || dataUrl === "data:,") {
        throw new Error("分享图生成失败。");
      }

      setShareImageUrl(dataUrl);
      setShareDialogOpen(true);
    } catch (error) {
      setShareError(
        error instanceof Error ? error.message : "分享图生成失败。",
      );
    } finally {
      setShareStatus("idle");
    }
  }

  const edition = result.storyId + "." + pages.map(page => page.editRevision || 0).join(".");
  return (
    <div className={workspace ? "studio-shell" : "preview-wrap"}>
      {variant === "own" && workspace && <StoryWorkbench
        {...workspace}
        book={{ ...result, pages }}
        onBack={onBack}
        onTool={setTool}
        quality={illustrationQualitySummary}
        onRetry={n => void handleRetryPage(n)}
        onDesign={(coverTitle, edition) => {
          onResultUpdateRef.current?.({ ...result, coverTitle, edition, pages, imagesPending: hasPendingImages });
          setShareImageUrl(null);
          setShareDialogOpen(false);
          clearSocialSharePreview();
        }}
        onHolds={setHeld}
        redrawRef={redrawRef}
        enqueueArtwork={enqueueArtwork}
        onChange={next => {
          setPages(current => current.map(p =>
            p.page === next.page && (next.editRevision ?? 0) > (p.editRevision ?? 0) ? next : p));
          setShareImageUrl(null);
          setShareDialogOpen(false);
          clearSocialSharePreview();
        }}
      />}
      {variant !== "own" ? (
        <button className="back-btn" onClick={onBack}>
          ← {backLabel || "返回重新生成"}
        </button>
      ) : null}

      {(!workspace || variant !== "own") && <section className="preview-header">
        <div className="preview-badge">
          {isSamplePreview
            ? "精选绘本 · 等待时先读一本"
            : isCustomPreview
              ? `${result.freeChanceLabel} · ${result.totalPages} 页成品`
              : allImagesReady
                ? result.freeChanceLabel
                : illustrationProgress.status === "partially_failed"
                  ? "故事文字已完成 · 部分插图待重试"
                  : hasDemoImages
                    ? "故事文字已完成 · 插图处理中"
                    : "故事文字已完成 · 插图生成中"}
        </div>
        <h2>{result.coverTitle}</h2>
        <p>
          {isSamplePreview
            ? "这是一本文字和插图都已准备好的精选绘本，可以在等待专属绘本时先读。"
            : isCustomPreview
              ? "这是一套已完成的绘本案例，可以查看成品节奏、画面一致性，也可以生成分享长图。"
              : `故事文字已完成 ${result.totalPages} 页。${
                allImagesReady
                  ? " 文字和插图都已完成，可以直接朗读、预览，或生成一张适合分享的 PNG 长图。"
                  : illustrationProgress.status === "partially_failed"
                    ? ` 已有 ${illustrationProgress.complete}/${illustrationProgress.total} 页插图完成，未完成页面可以统一重试。`
                    : ` 插图正在逐页生成（${illustrationProgress.complete}/${illustrationProgress.total}）。`
              }`}
        </p>
      </section>}

      {variant === "own" && tool === "more" && (
        <StudioDialog title={t("绘本工具","Book tools")} en={en} onClose={() => setTool(null)}>
          <div className={studio.menu}>
            {workspace?.growth && <Link href={workspace.growth.href}>
              <CalendarDots />{t("查看时间轴","Timeline")}<small>{workspace.growth.name}{workspace.growth.version ? " · " + workspace.growth.version + t(" 个版本", " versions") : ""}</small>
            </Link>}
            {result.input.protagonistFamilyCharacterId && <button onClick={handleContinueWithCharacter}>
              <MagicWand/>{t("沿用角色创作下一本","Create another story with this character")}
            </button>}
            {sourceLibraryHref && <Link href={sourceLibraryHref}><BookOpenText/>{t("查看原始馆藏故事","Read the original book")}</Link>}
            <button onClick={() => setTool("reader")}><BookOpenText/>{t("打开阅读器","Open reader")}<small>{t("睡前模式 · 精装阅读","Bedtime and album view")}</small></button>
            {STORY_VIDEO_ENABLED && allImagesReady && <button onClick={() => setTool("video")}><FilmSlate/>{t("生成绘本视频","Create a video")}</button>}
            {illustrationQualitySummary && <>
              <div className={studio.quality}>
                <CheckCircle weight="fill"/>
                <div>
                  <strong>{illustrationQualitySummary.warning > 0
                    ? t(illustrationQualitySummary.warning + " 页建议复查", "Some illustrations need review")
                    : illustrationQualitySummary.checked === illustrationQualitySummary.total
                      ? t("插图质量检查通过","Illustrations checked") : t("插图质量已检查","Art reviewed")}</strong>
                  <p>{t("已检查 " + illustrationQualitySummary.checked + "/" + illustrationQualitySummary.total +
                    " 页的尺寸、清晰度和占位图残留","Checked size, sharpness and placeholders.")}</p>
                </div>
              </div>
              {pages.filter(p => p.imageQuality?.status === "warning").map(p => <button key={p.page}
                onClick={() => {workspace?.onSelect(p.page); setTool(null);}}>
                {t("复查第 " + p.page + " 页","Review page " + p.page)}
              </button>)}
            </>}
            {retryablePageNumbers.length > 0 && <button disabled={!!retryingPages.length} onClick={() => { setTool(null); void handleRetryAllPages(); }}>
              {t("重试未完成插图（" + retryablePageNumbers.length + "）","Retry missing illustrations")}
            </button>}
            {!allImagesReady && pendingElapsedLabel && <small>{pendingElapsedLabel}</small>}
          </div>
        </StudioDialog>
      )}
      {variant === "own" && tool === "reader" && (
        <StudioDialog wide title={result.coverTitle} en={en} onClose={() => setTool(null)}>
        <section id="story-reader" className="personalized-reader" aria-label="专属绘本阅读器">
          <LibraryBookExperience
            key={edition}
            title={result.coverTitle}
            byline={result.edition?.byline}
            dedication={result.edition?.dedication || result.input.dedication}
            initialEdition={result.edition}
            pages={pages}
            accent="#df6d47"
            storyKey={edition}
            initialLanguageMode={defaultNarrationMode(result.input.language)}
            contentType="personalized"
            contentId={result.storyId}
            preferCloudTts={true}
            initialReaderMode="turn"
            onRetryIllustration={(pageNumber) => {
              if (redrawRef.current && pages[pageNumber - 1]?.imageStatus === "complete") {
                setTool(null);
                redrawRef.current(pageNumber);
              } else {
                void handleRetryPage(pageNumber);
              }
            }}
            isIllustrationRetryable={(page) =>
              retryablePageNumbers.includes(page.page)
            }
            getIllustrationStatusDetail={(page) => {
              if (page.imageStatus === "failed") {
                return page.imageError || "插图生成失败，请重新生成本页";
              }
              if (page.imageStatus === "pending") {
                const startedAtMs = getImageStartedAtMs(page);
                return startedAtMs === null
                  ? "正在生成插图"
                  : `正在生成 · 已等待 ${formatElapsed(nowMs - startedAtMs)}`;
              }
              return undefined;
            }}
            retryingIllustrationPages={retryingPages}
          />
        </section>
        </StudioDialog>
      )}
      {variant !== "own" && (
        <section className="storybook-tools" aria-label="绘本工具">
          <NarrationToolbar
            pages={pages}
            storyKey={result.storyId}
            staticChineseAudioUrl={result.narrationAudio?.url}
          />
        </section>
      )}

      {shareDialogOpen && shareImageUrl ? (
        <div
          className="share-dialog-backdrop"
          role="presentation"
          onClick={() => setShareDialogOpen(false)}
        >
          <div
            className="share-dialog"
            ref={shareDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="分享长图预览"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="share-dialog-header">
              <div>
                <h3>分享长图预览</h3>
                <p>图片已由 Canvas 生成，手机上可长按图片保存。</p>
              </div>
              <button
                type="button"
                className="share-dialog-close"
                aria-label="关闭分享长图预览"
                onClick={() => setShareDialogOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="share-dialog-body">
              <img src={shareImageUrl} alt="生成的分享长图预览" />
            </div>
            <div className="share-dialog-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setShareDialogOpen(false)}
              >
                关闭
              </button>
              <button
                type="button"
                className="cta-btn share-download-link"
                onClick={handleDownloadShareImage}
              >
                下载 PNG
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <SocialShareDialog
        open={socialShareDialogOpen}
        onClose={() => setSocialShareDialogOpen(false)}
        previewPages={socialSharePreviewPages}
        bilingualText={socialShareBilingualText}
        packing={socialShareStatus === "packing"}
        onDownloadZip={handleDownloadSocialPack}
      />

      {isSamplePreview ? (
        <div className="sample-model-tabs" aria-label="切换生图模型效果">
          {SAMPLE_IMAGE_MODELS.map((model) => (
            <button
              key={model.id}
              type="button"
              className={`sample-model-tab ${
                activeSampleImageModel === model.id
                  ? "sample-model-tab-active"
                  : ""
              }`}
              aria-pressed={activeSampleImageModel === model.id}
              onClick={() => setActiveSampleImageModel(model.id)}
            >
              {model.label}
            </button>
          ))}
        </div>
      ) : null}

      {variant !== "own" ? (
        <section
          className="pages-grid"
          data-sample-model={isSamplePreview ? activeSampleImageModel : undefined}
        >
          {pages.map((page) => {
            const sampleImage = isSamplePreview ? getSamplePageImage(page) : null;

            return (
              <article
                key={page.page}
                className="page-card"
                aria-label={getPageLabel(page)}
              >
            <div
              className={`page-image-frame ${
                page.imageStatus === "pending" ||
                page.imageStatus === "demo" ||
                page.imageStatus === "failed"
                  ? "page-image-frame-loading"
                  : ""
              } ${activeImageActionsPage === page.page ? "page-image-frame-actions-open" : ""}`}
              onClick={() => {
                if (
                  page.imageStatus === "complete" &&
                  shouldUseTapImageActions()
                ) {
                  setActiveImageActionsPage((current) =>
                    current === page.page ? null : page.page,
                  );
                }
              }}
            >
              {sampleImage ? (
                <div className="page-image-stack">
                  <SampleStoryImage
                    placeholderSrc={sampleImage.placeholder}
                    realSrc={sampleImage.variants[activeSampleImageModel]}
                    alt={`Story page ${page.page}`}
                  />
                </div>
              ) : page.imageUrl ? (
                <img
                  src={page.imageUrl}
                  alt={`Story page ${page.page}`}
                  className="page-image"
                  data-provider={
                    page.imageProvider || page.imagePlannedProvider || ""
                  }
                  data-status={page.imageStatus || ""}
                  data-duration-ms={page.imageDurationMs ?? ""}
                  data-attempts={
                    page.imageAttempts ? page.imageAttempts.length : 0
                  }
                />
              ) : (
                <div
                  className="page-image placeholder"
                  data-planned-provider={page.imagePlannedProvider || ""}
                >
                  {page.imageStatus === "failed"
                    ? "插图生成失败，请稍后重试"
                    : "插图生成中"}
                </div>
              )}
              {page.imageStatus === "pending" || page.imageStatus === "demo" ? (
                <div className="image-loading-badge">
                  {page.imageStatus === "pending"
                    ? "正在替换真实插图"
                    : "等待生成"}
                </div>
              ) : null}
              {page.imageStatus === "failed" ? (
                <div className="image-error-badge">
                  {page.imageError || "插图生成失败，请重新生成本页"}
                </div>
              ) : null}
              {canRegenerateImages && page.imageStatus === "failed" ? (
                <button
                  type="button"
                  className="image-retry-btn"
                  onClick={() => handleRetryPage(page.page)}
                  disabled={retryingPages.includes(page.page)}
                >
                  {retryingPages.includes(page.page)
                    ? "正在重试..."
                    : "重新生成本页"}
                </button>
              ) : null}
              {canRegenerateImages && page.imageStatus === "complete" ? (
                <button
                  type="button"
                  className="image-refresh-btn"
                  aria-label={`重新生成第 ${page.page} 页插图`}
                  title="重新生成本页"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleRetryPage(page.page);
                  }}
                  disabled={retryingPages.includes(page.page)}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 12a9 9 0 0 1-15.2 6.5" />
                    <path d="M3 12A9 9 0 0 1 18.2 5.5" />
                    <path d="M18 2v4h-4" />
                    <path d="M6 22v-4h4" />
                  </svg>
                </button>
              ) : null}
            </div>
            <div className="page-copy">
              {page.zhText ? <p className="page-zh">{page.zhText}</p> : null}
              {page.enText ? <p className="page-en">{page.enText}</p> : null}
            </div>
              </article>
            );
          })}
        </section>
      ) : null}

      {variant === "own" && tool === "video" && allImagesReady && STORY_VIDEO_ENABLED && (
        <StudioDialog
          title={t("绘本视频","Book video")}
          en={en}
          locked={videoBusy}
          closeOnBackdropClick={false}
          onClose={() => {
            setVideoBusy(false);
            setTool(null);
          }}
        >
        <StoryVideoPanel
          key={edition + "." + result.coverTitle + "." + JSON.stringify(result.edition ?? null)}
          title={result.coverTitle}
          pages={pages}
          totalPages={result.totalPages}
          disabled={false}
          familyCharacterId={result.input.protagonistFamilyCharacterId}
          format="flipbook"
          edition={result.edition}
          dedication={result.input.dedication}
          en={en}
          onBusyChange={setVideoBusy}
        />
        </StudioDialog>
      )}

      {variant === "own" && tool === "share" && (
        <StudioDialog title={t("分享与导出","Share and export")} locked={!!pdfPage} en={en} onClose={() => setTool(null)}>
          {allImagesReady ? <>
            <div className={studio.menu}>
              <button aria-label={t("下载绘本 PDF","Download picture book PDF")} disabled={!!pdfPage || shareStatus !== "idle" || socialShareStatus !== "idle"} onClick={handleAlbumDownload}>
                <BookOpenText/>{t("下载绘本","Download picture book")}<small>{pdfPage ? t(`正在排版第 ${pdfPage} 页`, `Page ${pdfPage}`) : "PDF"}</small>
              </button>
              {STORY_VIDEO_ENABLED && <button disabled={!!pdfPage} onClick={() => setTool("video")}><FilmSlate/>{t("生成绘本视频","Create video")}</button>}
              <button disabled={!!pdfPage || shareStatus !== "idle" || socialShareStatus !== "idle"} onClick={handleShareImage}>
                <ImagesSquare/>{t("生成分享长图","Create long image")}<small>{shareStatus === "rendering" ? t("生成中…","Working…") : "PNG"}</small>
              </button>
              <button disabled={!!pdfPage || shareStatus !== "idle" || socialShareStatus !== "idle"} onClick={handleDownloadSocialPack}>
                <DownloadSimple/>{t("下载逐页分享包","Download all pages")}<small>{socialShareStatus !== "idle" ? t("生成中…","Working…") : "ZIP"}</small>
              </button>
            </div>
            {shareError && <p role="alert" className={studio.warning}>{shareError}</p>}
            <ShareLinkPanel key={edition} result={{ ...result, pages }}/>
          </> : <p className={studio.hint}>{t("还差 "+(result.totalPages-illustrationProgress.complete)+" 张插图，完成后就能生成视频、长图和阅读链接。","Finish the illustrations to share or export a video.")}</p>}
        </StudioDialog>
      )}
      {variant !== "own" ? <section className="tool-panel social-share-panel" aria-label="社交分享">
        <div className="social-share-toolbar">
          <div className="social-share-copy">
            <h3 className="section-accent-title">社交分享</h3>
            <p>弹窗预览 8 页中英绘本图片，并可一键下载完整 ZIP。</p>
          </div>
          <div className="social-icon-actions" aria-label="社交分享操作">
            <button
              type="button"
              className={`social-icon-btn ${shareStatus === "rendering" ? "social-icon-btn-busy" : ""}`}
              onClick={handleShareImage}
              disabled={shareStatus === "rendering" || socialShareStatus !== "idle" || !allImagesReady}
              aria-label="生成分享长图 PNG"
              title="生成分享长图 PNG"
            >
              {shareStatus === "rendering" ? <SpinnerGap aria-hidden="true" /> : <ImagesSquare aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`social-icon-btn ${socialShareStatus === "rendering" ? "social-icon-btn-busy" : ""}`}
              onClick={handleOpenSocialSharePreview}
              disabled={socialShareStatus !== "idle" || shareStatus === "rendering" || !allImagesReady}
              aria-label="预览微信、小红书分享包"
              title="预览微信、小红书分享包"
            >
              {socialShareStatus === "rendering" ? <SpinnerGap aria-hidden="true" /> : <ShareNetwork aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`social-icon-btn social-icon-btn-primary ${socialShareStatus === "packing" ? "social-icon-btn-busy" : ""}`}
              onClick={handleDownloadSocialPack}
              disabled={socialShareStatus !== "idle" || shareStatus === "rendering" || !allImagesReady}
              aria-label="下载社交分享包 ZIP"
              title="下载社交分享包 ZIP"
            >
              {socialShareStatus === "packing" ? <SpinnerGap aria-hidden="true" /> : <DownloadSimple aria-hidden="true" />}
            </button>
          </div>
        </div>
        {shareImageUrl ? (
          <div className="share-ready-row" aria-live="polite">
            <span>分享长图已生成。</span>
            <button type="button" className="secondary-btn share-open-btn" onClick={() => setShareDialogOpen(true)}>
              查看预览
            </button>
          </div>
        ) : null}
        {shareError ? <div className="tool-error">{shareError}</div> : null}
      </section> : null}

      {variant === "own" && waitingLibrary}
    </div>
  );
}

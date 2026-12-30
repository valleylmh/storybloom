"use client";

import { saveLibraryDownload } from "@/lib/library/download-client";
import type { LibraryBookAudioSet } from "@/lib/library-book-audio";
import { useAuth } from "@/hooks/useAuth";
import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  CheckCircle,
  Copy,
  DownloadSimple,
  FilmSlate,
  ImagesSquare,
  Info,
  PencilSimple,
  SpinnerGap,
  X,
} from "@phosphor-icons/react";
import StudioDialog from "@/components/book/StudioDialog";
import SocialShareDialog, {
  type SocialSharePreviewPage,
} from "@/components/book/SocialShareDialog";
import { createZipBlob } from "@/lib/client-zip";
import {
  createBilingualStoryText,
  createSocialShareFiles,
  createStoryLongShareImage,
  downloadBlob,
  sanitizeFileName,
} from "@/lib/social-share";
import type { Edition } from "@/lib/story-edition";
import type { StoryPage } from "@/types";

const StoryVideoPanel = dynamic(
  () => import("@/components/video/StoryVideoPanel"),
  {
    ssr: false,
    loading: () => <div role="status">正在加载视频工具…</div>,
  },
);

const STORY_VIDEO_ENABLED =
  process.env.NEXT_PUBLIC_STORY_VIDEO_ENABLED !== "0";

type ShareStatus = "idle" | "copied" | "error";

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below when Clipboard API is unavailable outside a trusted gesture.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();

  if (!copied) {
    throw new Error("复制失败");
  }
}

export default function LibraryBookTools({
  libraryAudio,
  publicBookId,
  title: originalTitle,
  englishTitle,
  pages,
  shareUrl,
  edition,
  dedication,
  onOpenWorkbench,
  en: english,
}: {
  publicBookId?: string;
  libraryAudio?: LibraryBookAudioSet;
  title: string;
  englishTitle?: string;
  pages: StoryPage[];
  shareUrl?: string;
  edition?: Partial<Edition>;
  dedication?: string;
  onOpenWorkbench?: () => void;
  en?: boolean;
}) {
  const { session } = useAuth();
  const { isEn } = useLocale();
  const en = english ?? isEn;
  const title = en && englishTitle || originalTitle;
  const t = (zh: string, enText: string) => (en ? enText : zh);
  const [videoDialogOpen, setVideoDialogOpen] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [shareStatus, setShareStatus] = useState<ShareStatus>("idle");
  const [shareMessage, setShareMessage] = useState("");
  const [longImageStatus, setLongImageStatus] = useState<"idle" | "rendering">(
    "idle",
  );
  const [longImageUrl, setLongImageUrl] = useState<string | null>(null);
  const [longImageDialogOpen, setLongImageDialogOpen] = useState(false);
  const [socialShareStatus, setSocialShareStatus] = useState<
    "idle" | "rendering" | "packing"
  >("idle");
  const [socialShareDialogOpen, setSocialShareDialogOpen] = useState(false);
  const [socialSharePreviewPages, setSocialSharePreviewPages] = useState<
    SocialSharePreviewPage[]
  >([]);
  const [quotaHintPinned, setQuotaHintPinned] = useState(false);
  const [quotaHintHover, setQuotaHintHover] = useState(false);
  const quotaHintOpen = quotaHintPinned || quotaHintHover;
  const quotaHintRef = useRef<HTMLDivElement | null>(null);
  const quotaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const quotaHoverCloseTimerRef = useRef<number | null>(null);
  const quotaPopoverId = useId();
  const socialShareFilesRef = useRef<File[] | null>(null);
  const socialSharePreviewUrlsRef = useRef<string[]>([]);

  const clearQuotaHoverCloseTimer = () => {
    if (quotaHoverCloseTimerRef.current !== null) {
      window.clearTimeout(quotaHoverCloseTimerRef.current);
      quotaHoverCloseTimerRef.current = null;
    }
  };

  const closeQuotaHint = () => {
    clearQuotaHoverCloseTimer();
    setQuotaHintPinned(false);
    setQuotaHintHover(false);
  };

  const handleQuotaPointerEnter = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearQuotaHoverCloseTimer();
    setQuotaHintHover(true);
  };

  const handleQuotaPointerLeave = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearQuotaHoverCloseTimer();
    quotaHoverCloseTimerRef.current = window.setTimeout(() => {
      quotaHoverCloseTimerRef.current = null;
      setQuotaHintHover(false);
    }, 140);
  };

  useEffect(() => {
    return () => {
      clearQuotaHoverCloseTimer();
    };
  }, []);

  useEffect(() => {
    if (!quotaHintOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        quotaHintRef.current &&
        event.target instanceof Node &&
        !quotaHintRef.current.contains(event.target)
      ) {
        closeQuotaHint();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeQuotaHint();
        quotaTriggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [quotaHintOpen]);

  useEffect(() => {
    return () => {
      socialSharePreviewUrlsRef.current.forEach((url) => {
        URL.revokeObjectURL(url);
      });
    };
  }, []);

  const allImagesReady = useMemo(
    () =>
      pages.length > 0 &&
      pages.every(
        (page) => Boolean(page.imageUrl) && page.imageStatus === "complete",
      ),
    [pages],
  );
  const bilingualText = useMemo(
    () => createBilingualStoryText(title, pages),
    [title, pages],
  );

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await copyText(shareUrl);
      setShareStatus("copied");
      setShareMessage(
        t(
          "阅读链接已复制，可以发给家人朋友。",
          "Reading link copied. Ready to share with family and friends.",
        ),
      );
    } catch {
      setShareStatus("error");
      setShareMessage(
        t(
          "复制失败，请直接复制浏览器地址。",
          "Could not copy link. Please copy the URL from your browser.",
        ),
      );
    }
  }

  async function handleCreateLongImage() {
    if (!allImagesReady) {
      setShareStatus("error");
      setShareMessage(
        t(
          "本书插图还没有全部就绪，暂时无法生成分享长图。",
          "Illustrations are still loading. Please try again shortly.",
        ),
      );
      return;
    }

    if (longImageUrl) {
      setLongImageDialogOpen(true);
      return;
    }

    setLongImageStatus("rendering");
    setShareMessage("");
    try {
      const dataUrl = await createStoryLongShareImage(title, pages, {
        subtitle: t(
          "StoryBloom · 中英双语绘本",
          "StoryBloom · Bilingual Picture Book",
        ),
        badge: t(`${pages.length} 页完整绘本`, `${pages.length} illustrated pages`),
      });
      setLongImageUrl(dataUrl);
      setLongImageDialogOpen(true);
      setShareStatus("idle");
    } catch (error) {
      setShareStatus("error");
      setShareMessage(
        error instanceof Error
          ? error.message
          : t(
              "分享长图生成失败，请重试。",
              "Failed to create share image. Please retry.",
            ),
      );
    } finally {
      setLongImageStatus("idle");
    }
  }

  async function handleDownloadLongImage() {
    if (!longImageUrl || longImageStatus !== "idle") return;
    setLongImageStatus("rendering");
    setShareMessage("");
    try {
      await saveLibraryDownload(publicBookId, "png", session?.access_token, en, () => {
        const link = document.createElement("a");
        link.href = longImageUrl;
        link.download = `storybloom-${sanitizeFileName(title)}-share.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      });
    } catch (error) {
      setShareStatus("error");
      setShareMessage(error instanceof Error ? error.message : t("下载失败", "Download failed"));
    } finally {
      setLongImageStatus("idle");
    }
  }

  async function getOrCreateSocialShareFiles() {
    if (socialShareFilesRef.current) {
      return socialShareFilesRef.current;
    }

    const files = await createSocialShareFiles(title, pages, bilingualText);
    const imageFiles = files.filter((file) =>
      file.name.startsWith("images/page-"),
    );
    if (imageFiles.length !== pages.length) {
      throw new Error(
        t(
          "社交分享图片没有生成完整，请重试。",
          "Could not render all share pages. Please retry.",
        ),
      );
    }

    socialSharePreviewUrlsRef.current.forEach((url) => {
      URL.revokeObjectURL(url);
    });
    const previewUrls = imageFiles.map((file) => URL.createObjectURL(file));
    socialSharePreviewUrlsRef.current = previewUrls;
    socialShareFilesRef.current = files;
    setSocialSharePreviewPages(
      pages.map((page, index) => ({
        page: page.page,
        imageUrl: previewUrls[index],
      })),
    );
    return files;
  }

  async function handleOpenSharePreview() {
    if (!allImagesReady) {
      setShareStatus("error");
      setShareMessage(
        t(
          "本书插图还没有全部就绪，暂时无法生成分享预览。",
          "Illustrations are still loading. Please try again shortly.",
        ),
      );
      return;
    }

    setSocialShareStatus("rendering");
    setShareMessage("");
    try {
      await getOrCreateSocialShareFiles();
      setSocialShareDialogOpen(true);
      setShareStatus("idle");
    } catch (error) {
      setShareStatus("error");
      setShareMessage(
        error instanceof Error
          ? error.message
          : t(
              "分享预览生成失败，请重试。",
              "Failed to prepare share pack. Please retry.",
            ),
      );
    } finally {
      setSocialShareStatus("idle");
    }
  }

  async function handleDownloadSocialPack() {
    setShareMessage("");
    setSocialShareStatus("packing");
    try {
      const files = await getOrCreateSocialShareFiles();
      const zip = await createZipBlob(
        files.map((file) => ({ name: file.name, data: file })),
      );
      await saveLibraryDownload(publicBookId, "zip", session?.access_token, en, () =>
        downloadBlob(zip, `storybloom-${sanitizeFileName(title)}-social.zip`));
    } catch (error) {
      setShareStatus("error");
      setShareMessage(
        error instanceof Error
          ? error.message
          : t("社交分享包生成失败。", "Failed to pack ZIP."),
      );
    } finally {
      setSocialShareStatus("idle");
    }
  }

  const busy = longImageStatus !== "idle" || socialShareStatus !== "idle";

  return (
    <section
      className="library-book-tools library-book-tools-unified"
      aria-label={t("绘本视频与分享", "Book video and sharing")}
    >
      <div className="tool-panel library-book-tools-card">
        <div className="library-book-tools-copy">
          <div className="library-book-tools-heading" ref={quotaHintRef}>
            <h3 className="section-accent-title">
              {t("视频与分享", "Video & Share")}
            </h3>
            {publicBookId ? (
              <>
                <button
                  ref={quotaTriggerRef}
                  type="button"
                  className={`library-quota-hint-trigger ${quotaHintOpen ? "is-open" : ""}`}
                  aria-label={t("查看下载额度说明", "View download limit details")}
                  aria-expanded={quotaHintOpen}
                  aria-controls={quotaPopoverId}
                  onPointerEnter={handleQuotaPointerEnter}
                  onPointerLeave={handleQuotaPointerLeave}
                  onClick={() => {
                    clearQuotaHoverCloseTimer();
                    if (quotaHintPinned) {
                      setQuotaHintPinned(false);
                      setQuotaHintHover(false);
                    } else {
                      setQuotaHintPinned(true);
                    }
                  }}
                >
                  <Info
                    aria-hidden="true"
                    size={16}
                    weight="regular"
                  />
                </button>
                {quotaHintOpen ? (
                  <div
                    id={quotaPopoverId}
                    className="library-quota-hint-popover"
                    role="note"
                    aria-label={t("下载额度说明", "Download limits")}
                    onPointerEnter={handleQuotaPointerEnter}
                    onPointerLeave={handleQuotaPointerLeave}
                  >
                    <div className="library-quota-hint-popover-head">
                      <span>{t("下载额度说明", "Download limits")}</span>
                      <button
                        type="button"
                        className="library-quota-hint-close"
                        aria-label={t("关闭下载额度说明", "Close download limit details")}
                        onClick={closeQuotaHint}
                      >
                        <X aria-hidden="true" size={14} weight="bold" />
                      </button>
                    </div>
                    <div className="library-quota-hint-popover-body">
                      {t(
                        "PDF、ZIP 和长图合计每 5 小时可下载 5 本新书，每天 10 本（北京时间）。当天重复下载不扣额度。多人共用的浏览器和网络另有保护上限。",
                        "PDF, ZIP and PNG share a limit of 5 books per 5 hours and 10 per day (UTC+8). Same-day repeats are free. Shared browser and network limits also apply.",
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
          <p>
            {t(
              "生成 3D 翻书视频，或直接导出分享长图、逐页图包与阅读链接。",
              "Create a 3D flipbook video, or export share images, page packs, and links.",
            )}
          </p>
        </div>

        <div className="library-book-tools-icons" role="group" aria-label={t("视频与分享操作", "Video and share actions")}>
          {STORY_VIDEO_ENABLED ? (
            <button
              type="button"
              className="library-book-tool-tile"
              disabled={!allImagesReady || busy}
              title={t("生成 16:9 翻书视频", "Create 16:9 flipbook video")}
              onClick={() => {
                setShareMessage("");
                setVideoDialogOpen(true);
              }}
            >
              <span className="library-book-tool-icon">
                <FilmSlate aria-hidden="true" weight="duotone" />
              </span>
              <span className="library-book-tool-label">
                {t("绘本视频", "Video")}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            className="library-book-tool-tile"
            disabled={!allImagesReady || busy}
            title={t("生成分享长图 PNG", "Create long share image (PNG)")}
            onClick={() => void handleCreateLongImage()}
          >
            <span className="library-book-tool-icon">
              {longImageStatus === "rendering" ? (
                <SpinnerGap aria-hidden="true" className="spin" />
              ) : (
                <ImagesSquare aria-hidden="true" weight="duotone" />
              )}
            </span>
            <span className="library-book-tool-label">
              {longImageStatus === "rendering"
                ? t("生成中…", "Working…")
                : t("分享长图", "Long PNG")}
            </span>
          </button>

          <button
            type="button"
            className="library-book-tool-tile"
            disabled={!allImagesReady || busy}
            title={t("预览并下载逐页分享包 ZIP", "Preview & download page pack (ZIP)")}
            onClick={() => void handleOpenSharePreview()}
          >
            <span className="library-book-tool-icon">
              {socialShareStatus !== "idle" ? (
                <SpinnerGap aria-hidden="true" className="spin" />
              ) : (
                <DownloadSimple aria-hidden="true" weight="duotone" />
              )}
            </span>
            <span className="library-book-tool-label">
              {socialShareStatus !== "idle"
                ? t("打包中…", "Working…")
                : t("逐页分享", "Page Pack")}
            </span>
          </button>

          {shareUrl ? (
            <button
              type="button"
              className={`library-book-tool-tile ${shareStatus === "copied" ? "is-done" : ""}`}
              disabled={busy}
              title={t("复制公开阅读链接", "Copy reading link")}
              onClick={() => void handleCopyLink()}
            >
              <span className="library-book-tool-icon">
                {shareStatus === "copied" ? (
                  <CheckCircle aria-hidden="true" weight="fill" />
                ) : (
                  <Copy aria-hidden="true" weight="duotone" />
                )}
              </span>
              <span className="library-book-tool-label">
                {shareStatus === "copied"
                  ? t("已复制", "Copied")
                  : t("复制链接", "Copy Link")}
              </span>
            </button>
          ) : null}

          {onOpenWorkbench ? (
            <button
              type="button"
              className="library-book-tool-tile"
              disabled={busy}
              title={t("前往工作台创建家庭分享与 PDF", "Manage family share & PDF in studio")}
              onClick={onOpenWorkbench}
            >
              <span className="library-book-tool-icon">
                <PencilSimple aria-hidden="true" weight="duotone" />
              </span>
              <span className="library-book-tool-label">
                {t("家庭分享", "Studio Share")}
              </span>
            </button>
          ) : null}
        </div>

        {shareMessage ? (
          <p
            className={`library-share-message ${shareStatus === "error" ? "library-share-message-error" : ""}`}
            role={shareStatus === "error" ? "alert" : "status"}
            aria-live="polite"
          >
            {shareMessage}
          </p>
        ) : null}
      </div>

      {videoDialogOpen && STORY_VIDEO_ENABLED ? (
        <StudioDialog
          title={t("绘本视频", "Book video")}
          en={en}
          tone="library"
          locked={videoBusy}
          closeOnBackdropClick={false}
          onClose={() => {
            setVideoBusy(false);
            setVideoDialogOpen(false);
          }}
        >
          <StoryVideoPanel
            libraryAudio={libraryAudio}
            key={`${title}.${pages.length}.${JSON.stringify(edition ?? null)}`}
            title={title}
            pages={pages}
            totalPages={pages.length}
            disabled={!allImagesReady}
            format="flipbook"
            edition={edition}
            dedication={dedication}
            en={en}
            tone="library"
            onBusyChange={setVideoBusy}
          />
        </StudioDialog>
      ) : null}

      {longImageDialogOpen && longImageUrl ? (
        <div
          className="share-dialog-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setLongImageDialogOpen(false);
            }
          }}
        >
          <div
            className="share-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-long-share-title"
          >
            <div className="share-dialog-header">
              <div>
                <h3 id="library-long-share-title">
                  {t("绘本分享长图", "Story share image")}
                </h3>
                <p>
                  {t(
                    "保存高清长图，发朋友圈或保存留念。",
                    "Save this high-resolution image to share or keep.",
                  )}
                </p>
              </div>
              <button
                type="button"
                className="share-dialog-close"
                aria-label={t("关闭分享长图预览", "Close share image preview")}
                onClick={() => setLongImageDialogOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="share-dialog-body">
              <img
                src={longImageUrl}
                alt={t(`《${title}》分享长图`, `Share image for ${title}`)}
              />
            </div>
            {shareStatus === "error" && shareMessage && <p role="alert">{shareMessage}</p>}
            <div className="share-dialog-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setLongImageDialogOpen(false)}
              >
                {t("关闭", "Close")}
              </button>
              <button
                type="button"
                className="cta-btn"
                disabled={busy}
                onClick={handleDownloadLongImage}
              >
                {t("下载 PNG", "Download PNG")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <SocialShareDialog
        open={socialShareDialogOpen}
        onClose={() => setSocialShareDialogOpen(false)}
        previewPages={socialSharePreviewPages}
        bilingualText={bilingualText}
        packing={socialShareStatus === "packing"}
        downloadError={shareStatus === "error" ? shareMessage : ""}
        onDownloadZip={handleDownloadSocialPack}
      />
    </section>
  );
}

"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChatCircleDots,
  Check,
  Copy,
  DownloadSimple,
  Gift,
  Heart,
  PaperPlaneTilt,
  SpinnerGap,
  X,
} from "@phosphor-icons/react";
import { copyTextToClipboard } from "@/lib/social-share";
import styles from "./LibraryBookFloatingActions.module.css";

export type LibraryBookFloatingActionsConfig = {
  feedbackEnabled?: boolean;
  supportQrCodeUrl?: string;
  supportLabel?: string;
};

const FEEDBACK_TYPES = ["文字", "插图", "朗读", "其他建议"] as const;

export default function LibraryBookFloatingActions({
  title,
  contentId,
  pageNumbers,
  currentPage,
  feedbackEnabled,
  supportQrCodeUrl,
  supportLabel = "自愿支持绘本创作",
}: LibraryBookFloatingActionsConfig & {
  title: string;
  contentId: string;
  pageNumbers: number[];
  currentPage?: number;
}) {
  const { t, isEn } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [openDialog, setOpenDialog] = useState<"feedback" | "support" | null>(null);
  const [feedbackType, setFeedbackType] = useState<string>("其他建议");
  const [feedbackPage, setFeedbackPage] = useState("all");
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [feedbackError, setFeedbackError] = useState(false);
  const [supportMessage, setSupportMessage] = useState("");
  const [supportError, setSupportError] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const feedbackRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!openDialog || !dialog) return;

    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [openDialog]);

  function openFeedback() {
    // Keep a filled or pending draft associated with its original page.
    if (!submitting && (!feedbackText.trim() || sent)) {
      const nextPage = currentPage === undefined ? "all" : String(currentPage);
      if (sent || nextPage !== feedbackPage) resetFeedbackStatus();
      if (sent) setFeedbackText("");
      setFeedbackPage(nextPage);
    }
    setOpenDialog("feedback");
  }

  function openSupport() {
    setSupportMessage("");
    setSupportError(false);
    setLinkCopied(false);
    setOpenDialog("support");
  }

  function readingUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  function resetFeedbackStatus() {
    setFeedbackMessage("");
    setFeedbackError(false);
    setSent(false);
    feedbackRequestIdRef.current = null;
  }

  function feedbackBody() {
    return [
      "StoryBloom 绘本反馈",
      `绘本：${title}`,
      `页面：${feedbackPage === "all" ? t("整本绘本", "Entire book") : `第 ${feedbackPage} 页`}`,
      `类型：${feedbackType}`,
      `链接：${readingUrl()}`,
      "",
      feedbackText.trim(),
    ].join("\n");
  }

  async function prepareFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || sent) return;
    if (!feedbackText.trim()) {
      setFeedbackError(true);
      setFeedbackMessage(t("请先写下你的反馈。", "Enter your feedback first."));
      return;
    }

    setFeedbackError(false);
    if (feedbackEnabled) {
      setSubmitting(true);
      setFeedbackMessage("");
      try {
        // Reuse this key when an unchanged draft retries after an ambiguous result.
        feedbackRequestIdRef.current ??= crypto.randomUUID();
        const response = await fetch("/api/library/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contentId,
            page: feedbackPage === "all" ? null : Number(feedbackPage),
            type: feedbackType,
            message: feedbackText.trim(),
            requestId: feedbackRequestIdRef.current,
          }),
        });
        const result = await response.json() as { ok?: boolean; error?: string };
        if (!response.ok || result.ok !== true) {
          throw new Error(result.error || t("暂时无法确认发送，请稍后重试。", "Unable to confirm delivery. Please try again."));
        }
        setSent(true);
        setFeedbackMessage(t("反馈已发送，谢谢你的建议！", "Thank you for your feedback!"));
      } catch (error) {
        setFeedbackError(true);
        setFeedbackMessage(error instanceof Error ? error.message : t("暂时无法确认发送，请稍后重试。", "Unable to confirm delivery. Please try again."));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    await copyFeedback();
  }

  async function copyFeedback() {
    try {
      await copyTextToClipboard(feedbackBody());
      setFeedbackError(false);
      setFeedbackMessage(sent ? t("反馈内容已复制。", "Feedback copied.") : t("反馈内容已复制，尚未发送。", "Feedback copied but not sent."));
    } catch {
      setFeedbackError(true);
      setFeedbackMessage(t("复制失败，请手动复制反馈内容。", "Copy failed. Please copy your feedback manually."));
    }
  }

  async function copyReadingLink() {
    try {
      await copyTextToClipboard(readingUrl());
      setLinkCopied(true);
      setSupportError(false);
      setSupportMessage(t("阅读链接已复制，可以分享给家人朋友。", "Reading link copied."));
    } catch {
      setSupportError(true);
      setSupportMessage(t("复制失败，请直接复制浏览器地址。", "Please copy the address from your browser."));
    }
  }

  const message = openDialog === "feedback" ? feedbackMessage : supportMessage;
  const copyFailed = openDialog === "feedback" ? feedbackError : supportError;

  return (
    <>
      <div
        className={`library-floating-actions-dock ${styles.dock}`}
        role="group"
        aria-label={t("绘本反馈与支持", "Feedback and support")}
      >
        <button
          type="button"
          className={styles.bubble}
          aria-label={t("意见反馈", "Feedback")}
          aria-haspopup="dialog"
          aria-expanded={openDialog === "feedback"}
          onClick={openFeedback}
        >
          <ChatCircleDots size={20} aria-hidden="true" />
          <span>{t("反馈", "Feedback")}</span>
        </button>
        <button
          type="button"
          className={`${styles.bubble} ${styles.supportBubble}`}
          aria-label={t("支持创作", "Support our work")}
          aria-haspopup="dialog"
          aria-expanded={openDialog === "support"}
          onClick={openSupport}
        >
          <Gift size={20} aria-hidden="true" />
          <span>{t("支持", "Support")}</span>
        </button>
      </div>

      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby="library-floating-dialog-title"
        aria-describedby="library-floating-dialog-description"
        onClose={() => setOpenDialog(null)}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) {
            setOpenDialog(null);
          }
        }}
      >
        {openDialog ? (
          <>
            <button
              type="button"
              className={styles.close}
              aria-label={openDialog === "feedback" ? t("关闭意见反馈", "Close feedback") : t("关闭支持创作", "Close support")}
              onClick={() => setOpenDialog(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>

            {openDialog === "feedback" ? (
              <>
                <div className={styles.dialogIcon}><ChatCircleDots size={25} aria-hidden="true" /></div>
                <p className={styles.eyebrow}>{t("一起把绘本做得更好", "Help improve this book")}</p>
                <h2 id="library-floating-dialog-title">{t("意见反馈", "Feedback")}</h2>
                <p id="library-floating-dialog-description" className={styles.description}>
                  {t("哪一处需要改进，或者有什么新点子？我们愿意听听。", "What could we improve? We would love to hear your ideas.")}
                </p>
                <p className={styles.bookContext}>{t("正在阅读", "Reading")} · {title}</p>
                <form className={styles.form} onSubmit={prepareFeedback}>
                  <fieldset className={styles.categories} disabled={submitting}>
                    <legend>{t("反馈类型", "Category")}</legend>
                    <div>
                      {FEEDBACK_TYPES.map((type) => (
                        <label key={type} className={feedbackType === type ? styles.selectedCategory : ""}>
                          <input
                            type="radio"
                            name="feedback-type"
                            value={type}
                            checked={feedbackType === type}
                            onChange={() => { setFeedbackType(type); resetFeedbackStatus(); }}
                          />
                          <span>{isEn ? ({ "文字": "Text", "插图": "Art", "朗读": "Audio", "其他建议": "Other" })[type] : type}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className={styles.field}>
                    <span>{t("关联页面", "Page")}</span>
                    <select disabled={submitting} value={feedbackPage} onChange={(event) => { setFeedbackPage(event.target.value); resetFeedbackStatus(); }}>
                      <option value="all">{t("整本绘本", "Entire book")}</option>
                      {pageNumbers.map((page) => <option key={page} value={page}>{t(`第 ${page} 页`, `Page ${page}`)}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>{t("想告诉我们的话", "Your message")}</span>
                    <textarea
                      rows={4}
                      required
                      maxLength={1000}
                      placeholder={t("例如：这一页的英文有个小错误，或者想听到更慢一点的朗读……", "For example, a typo or a request for slower narration…")}
                      value={feedbackText}
                      disabled={submitting}
                      onChange={(event) => { setFeedbackText(event.target.value); resetFeedbackStatus(); }}
                    />
                  </label>
                  <div className={styles.formFooter}>
                    <small>{t("会附上绘本名称、页码和阅读链接", "Includes the book title, page and reading link")}</small>
                    <span>{feedbackText.length}/1000</span>
                  </div>
                  <button type="submit" className={styles.primaryAction} disabled={submitting || sent}>
                    {submitting ? <SpinnerGap className="spin" aria-hidden="true" /> : sent ? <Check aria-hidden="true" /> : feedbackEnabled ? <PaperPlaneTilt aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    {submitting ? t("正在发送…", "Sending…") : sent ? t("已发送", "Sent") : feedbackEnabled ? t("提交反馈", "Send feedback") : t("复制反馈内容", "Copy feedback")}
                  </button>
                  {feedbackEnabled ? (
                    <button type="button" className={styles.copyAlternative} onClick={copyFeedback} disabled={submitting || !feedbackText.trim()}>
                      <Copy size={14} aria-hidden="true" /> {t("复制反馈内容", "Copy feedback")}
                    </button>
                  ) : null}
                </form>
              </>
            ) : (
              <div className={styles.supportContent}>
                <div className={`${styles.dialogIcon} ${styles.giftIcon}`}><Gift size={30} aria-hidden="true" /></div>
                <p className={styles.eyebrow}>{t("谢谢你喜欢这里的故事", "Thank you for reading")}</p>
                <h2 id="library-floating-dialog-title">{t("支持绘本创作", "Support our stories")}</h2>
                <p id="library-floating-dialog-description" className={styles.description}>
                  {t("让更多温暖的故事，陪伴孩子慢慢长大。", "Help us make more stories for children.")}
                </p>
                {supportQrCodeUrl ? (
                  <>
                    <div className={styles.qrFrame}>
                      <a href={supportQrCodeUrl} target="_blank" rel="noopener noreferrer" aria-label={t("查看支付宝收款码原图", "View full payment code")}>
                        <img src={supportQrCodeUrl} alt={t("支持 StoryBloom 绘本创作的收款码", "StoryBloom support code")} />
                      </a>
                    </div>
                    <p className={styles.supportLabel}>{supportLabel}</p>
                    <p className={styles.supportNote}>保存图片后，在支付宝扫一扫中从相册选择。<br />请由家长操作，自愿支持，不影响免费阅读。</p>
                  </>
                ) : (
                  <div className={styles.thankYou}>
                    <Heart size={26} weight="duotone" aria-hidden="true" />
                    <strong>{t("每一份喜欢，都是继续创作的动力", "Share a story you love")}</strong>
                    <p>{t("打赏方式正在准备中。把喜欢的绘本分享给朋友，也是一份很好的支持。", "Sharing a book with a friend helps support our work.")}</p>
                  </div>
                )}
                {supportQrCodeUrl ? (
                  <a className={styles.primaryAction} href={supportQrCodeUrl} download="StoryBloom-Alipay.png">
                    <DownloadSimple aria-hidden="true" /> {t("保存收款码", "Save code")}
                  </a>
                ) : null}
                <button type="button" className={supportQrCodeUrl ? styles.copyAlternative : styles.primaryAction} onClick={copyReadingLink}>
                  {linkCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {linkCopied ? t("阅读链接已复制", "Link copied") : t("复制链接，分享这本绘本", "Copy book link")}
                </button>
                <p className={styles.supportSignoff}>{t("每一次共读，都是故事最好的回响。", "Thank you for sharing this story.")}</p>
              </div>
            )}
            {message ? <p className={`${styles.message} ${copyFailed ? styles.error : ""}`} role={copyFailed ? "alert" : "status"}>{message}</p> : null}
          </>
        ) : null}
      </dialog>
    </>
  );
}

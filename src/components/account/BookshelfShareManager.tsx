"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CaretDown, Copy, LinkSimple, SpinnerGap, Trash } from "@phosphor-icons/react";
import styles from "./StoryCollection.module.css";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import {
  forgetStoredShare,
  listOwnedShareSummaries,
  readStoredShares,
  SHARE_LINKS_CHANGED_EVENT,
  type OwnedShareSummary,
  type StoredShare,
} from "@/lib/client-share-management";

type ManagedShare = {
  storyId?: string;
  coverTitle: string;
  share: StoredShare;
  revokedAt?: string;
};

function formatDate(value: string | undefined, isEn: boolean) {
  if (!value) return isEn ? "Never expires" : "永久有效";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return isEn ? "Unknown expiration" : "有效期未知";
  }
  const formatted = date.toLocaleDateString(isEn ? "en-US" : "zh-CN");
  if (date.getTime() <= Date.now()) {
    return isEn ? `Expired on ${formatted}` : `${formatted} 已过期`;
  }
  return isEn ? `Expires on ${formatted}` : `${formatted} 到期`;
}

function mergeShares(
  local: Record<string, StoredShare>,
  owned: OwnedShareSummary[],
  defaultTitle: string,
) {
  const merged = new Map<string, ManagedShare>();
  owned.forEach((share) => {
    merged.set(share.shareId, {
      storyId: share.clientStoryId,
      coverTitle: share.coverTitle,
      revokedAt: share.revokedAt,
      share: {
        shareId: share.shareId,
        deleteToken: "",
        url: `${window.location.origin}/s/${share.shareId}`,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt,
      },
    });
  });
  Object.entries(local).forEach(([storyId, share]) => {
    const ownedShare = merged.get(share.shareId);
    merged.set(share.shareId, {
      storyId,
      coverTitle: share.coverTitle || defaultTitle,
      share,
      revokedAt: ownedShare?.revokedAt,
    });
  });
  return [...merged.values()].sort((left, right) =>
    (right.share.createdAt || "").localeCompare(left.share.createdAt || ""),
  );
}

export default function BookshelfShareManager() {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <details
      className={styles.sync}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className={styles.syncSummary}>
        <span className={styles.syncTitle}>
          <LinkSimple size={15} weight="bold" aria-hidden="true" />
          <span>{t("管理已分享的链接", "Manage shared links")}</span>
        </span>
        <CaretDown size={14} weight="bold" aria-hidden="true" />
      </summary>
      <div className={styles.syncBody}>
        <ShareList active={open} />
      </div>
    </details>
  );
}

function ShareList({ active }: { active: boolean }) {
  const { isEn, t } = useLocale();
  const { session } = useAuth();
  const [local, setLocal] = useState<Record<string, StoredShare>>({});
  const [owned, setOwned] = useState<OwnedShareSummary[]>([]);
  const [busyId, setBusyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLocal(readStoredShares());
    if (!session?.access_token) {
      setOwned([]);
      setLoading(false);
      return;
    }
    try {
      setOwned(await listOwnedShareSummaries(session.access_token));
      setError("");
    } catch {
      setError(
        t(
          "账户分享列表暂时无法读取，本浏览器保存的撤销凭据仍然可用。",
          "Couldn't load account shares right now. Revoke tokens saved in this browser still work.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [session?.access_token, t]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener(SHARE_LINKS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(SHARE_LINKS_CHANGED_EVENT, refresh);
    };
  }, [active, refresh]);

  const defaultTitle = t("家庭专属绘本", "Family picture book");
  const entries = useMemo(
    () => mergeShares(local, owned, defaultTitle),
    [defaultTitle, local, owned],
  );
  if (!active) return null;
  if (entries.length === 0) {
    return (
      <p role="status">
        {loading
          ? t("正在读取分享列表…", "Loading shared links…")
          : error || t("还没有分享链接。", "No shared links yet.")}
      </p>
    );
  }

  async function handleRevoke(entry: ManagedShare) {
    const confirmText = isEn
      ? `Revoke the shared link for "${entry.coverTitle}"?`
      : `撤销《${entry.coverTitle}》的家庭分享吗？`;
    if (!window.confirm(confirmText)) return;
    setBusyId(entry.share.shareId);
    setError("");
    try {
      const response = await fetch("/api/share", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({
          shareId: entry.share.shareId,
          ...(entry.share.deleteToken
            ? { deleteToken: entry.share.deleteToken }
            : {}),
        }),
      });
      if (!response.ok && response.status !== 404) {
        throw new Error("share-revoke-failed");
      }
      if (entry.storyId) forgetStoredShare(entry.storyId);
      await refresh();
    } catch {
      setError(
        t(
          "撤销或公开图片清理尚未完成。管理凭据已保留，请稍后重试。",
          "Revoking or cleaning up public assets didn't finish. Your revoke token was kept—please try again.",
        ),
      );
    } finally {
      setBusyId("");
    }
  }

  return (
    <section
      className="bookshelf-share-manager"
      aria-label={t("分享管理", "Share management")}
    >
      <header>
        <p>{t("主动分享", "Active shares")}</p>
        <h2>{t("分享管理", "Share management")}</h2>
        <span>
          {t(
            "家庭作品默认私有；这里只有你主动创建的公开链接。",
            "Family books stay private by default. Only public links you created appear here.",
          )}
        </span>
      </header>
      <div className="bookshelf-share-list">
        {entries.map((entry) => (
          <article key={entry.share.shareId}>
            <div>
              <strong>{entry.coverTitle}</strong>
              <span>
                {entry.share.createdAt
                  ? isEn
                    ? `Created ${new Date(entry.share.createdAt).toLocaleDateString("en-US")} · `
                    : `${new Date(entry.share.createdAt).toLocaleDateString("zh-CN")} 创建 · `
                  : ""}
                {entry.revokedAt
                  ? t(
                      "已撤销，等待完成公开资源清理",
                      "Revoked · waiting to finish public cleanup",
                    )
                  : formatDate(entry.share.expiresAt, isEn)}
              </span>
            </div>
            <div>
              <a href={entry.share.url} target="_blank" rel="noreferrer">
                <LinkSimple /> {t("打开预览", "Preview")}
              </a>
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard?.writeText(entry.share.url)
                }
              >
                <Copy /> {t("复制", "Copy")}
              </button>
              <button
                type="button"
                className="bookshelf-share-revoke"
                disabled={busyId === entry.share.shareId}
                onClick={() => void handleRevoke(entry)}
              >
                {busyId === entry.share.shareId ? (
                  <SpinnerGap className="spin" />
                ) : (
                  <Trash />
                )}
                {t("撤销", "Revoke")}
              </button>
            </div>
          </article>
        ))}
      </div>
      {error ? (
        <p className="tool-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

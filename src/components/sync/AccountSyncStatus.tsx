"use client";
import Link from "next/link";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import { useAccountSync } from "./AccountSyncProvider";

function localizeSyncMessage(message: string, isEn: boolean, photoRecords: number): string {
  if (!isEn) return message;
  if (message.includes("登录后，绘本与成长记录自动同步")) {
    return "Sign in to sync your picture books and growth moments automatically.";
  }
  if (message.includes("正在同步账号记录")) return "Syncing your account…";
  if (message.includes("正在读取账号记录")) return "Loading account records…";
  if (message === "账号记录已同步") return "Account records are up to date.";
  if (message.includes("当前离线")) return "You're offline. Sync will resume when back online.";
  if (message.includes("同时修改")) {
    return "Conflicting edits detected. Both versions were kept—choose a version in sync details.";
  }
  if (message.includes("尚未同步成功")) {
    return 'Some items failed to sync. Click "Sync now" to retry.';
  }
  if (message.includes("等待授权")) {
    return `${photoRecords} local growth ${photoRecords === 1 ? "record" : "records"} with photos waiting for guardian consent.`;
  }
  if (message.includes("授权暂未保存")) {
    return "Couldn't save consent. Please check browser storage permissions and try again.";
  }
  if (message.includes("部分成长记录关联的绘本已删除")) {
    return "Some linked books were deleted; growth moments were kept without re-uploading deleted books.";
  }
  return message;
}

export default function AccountSyncStatus() {
  const { isEn, t } = useLocale();
  const { session, openLoginModal } = useAuth();
  const sync = useAccountSync();
  const displayMessage = localizeSyncMessage(sync.message, isEn, sync.photoRecords);

  return (
    <section
      className="account-sync-status"
      aria-label={t("账号同步状态", "Account sync status")}
    >
      <div role="status">
        <p>{displayMessage}</p>
        {session && sync.cloudCounts && (
          <small>
            {isEn
              ? `Last checked cloud archive: ${sync.cloudCounts.stories} ${sync.cloudCounts.stories === 1 ? "book" : "books"}, ${sync.cloudCounts.growth} growth ${sync.cloudCounts.growth === 1 ? "record" : "records"}`
              : `上次核对云端有 ${sync.cloudCounts.stories} 本绘本、${sync.cloudCounts.growth} 条成长记录`}
          </small>
        )}
      </div>
      {session ? (
        <button
          type="button"
          disabled={sync.loading}
          onClick={() => void sync.refresh()}
        >
          {sync.loading ? t("同步中…", "Syncing…") : t("立即同步", "Sync now")}
        </button>
      ) : (
        <Link
          href="/login?next=%2Fme%2Fbooks"
          onClick={(event) => openLoginModalFromLink(event, openLoginModal)}
        >
          {t("登录并同步", "Sign in & sync")}
        </Link>
      )}
      {sync.needsPhotoConsent ? (
        <label>
          <input
            type="checkbox"
            onChange={(event) => {
              if (event.target.checked) sync.allowPhotos();
            }}
          />
          {isEn
            ? `I am the parent/guardian and consent to syncing local growth records and photos to this account (${sync.photoRecords} pending).`
            : `我是监护人，已获授权，并同意将这台设备的成长记录及现场照片同步至当前账号。当前待同步 ${sync.photoRecords} 条。`}
        </label>
      ) : null}
      {sync.message.includes("同时修改") ? (
        <Link href="/me/settings#local-data-import">
          {t("处理版本冲突", "Resolve sync conflicts")}
        </Link>
      ) : null}
    </section>
  );
}

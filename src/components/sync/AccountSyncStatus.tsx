"use client";
import Link from "next/link";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useAuth } from "@/hooks/useAuth";
import { useAccountSync } from "./AccountSyncProvider";
export default function AccountSyncStatus() {
  const { session, openLoginModal } = useAuth();
  const sync = useAccountSync();
  return <section className="account-sync-status" aria-label="账号同步状态">
    <div role="status">
      <p>{sync.message}</p>
      {session && sync.cloudCounts && <small>上次核对云端有 {sync.cloudCounts.stories} 本绘本、{sync.cloudCounts.growth} 条成长记录</small>}
    </div>
    {session ? <button type="button" disabled={sync.loading} onClick={() => void sync.refresh()}>{sync.loading ? "同步中…" : "立即同步"}</button> : <Link href="/login?next=%2Fme%2Fbooks" onClick={(event) => openLoginModalFromLink(event, openLoginModal)}>登录并同步</Link>}
    {sync.needsPhotoConsent ? <label><input type="checkbox" onChange={(event) => { if (event.target.checked) sync.allowPhotos(); }} />我是监护人，已获授权，并同意将这台设备的成长记录及现场照片同步至当前账号。当前待同步 {sync.photoRecords} 条。</label> : null}
    {sync.message.includes("同时修改") ? <Link href="/me/settings#local-data-import">处理版本冲突</Link> : null}
  </section>;
}

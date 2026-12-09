export type SyncStage = "device" | "books" | "growth" | "upload";

export class SyncFailure extends Error {
  constructor(readonly stage: SyncStage, readonly original: unknown) {
    super("account-sync-failed");
  }
}

// PostgREST and IndexedDB errors can contain family IDs, signed URLs or filenames.
// Show only the operation and recognized public service codes.
export function describeSyncFailure(cause: unknown, fallbackStage: SyncStage) {
  const stage = cause instanceof SyncFailure ? cause.stage : fallbackStage;
  const error = cause instanceof SyncFailure ? cause.original : cause;
  const detail = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = String(detail.code || "");
  const status = Number(detail.status ?? detail.statusCode);
  const message = String(detail.message || "");
  const labels = { device: "读取本机数据", books: "读取云端绘本", growth: "读取云端成长记录", upload: "上传账号记录" };
  const prefix = labels[stage] + "失败。";
  const diagnostic = /^(PGRST\d{3}|[A-Z0-9]{5})$/.test(code) ? `（${code}）` : "";
  if (stage === "device") {
    if (message.includes("sync-meta-storage-blocked")) return prefix + "请关闭其他 StoryBloom 标签页，再回到原浏览器重试。";
    return prefix + "请在原浏览器保留记录，确认本站可以使用本机存储后重试。";
  }
  if (["PGRST204", "PGRST205", "42P01", "42703"].includes(code)) return prefix + "云端缺少所需的数据表或字段，请联系维护者。" + diagnostic;
  if (status === 401 || ["PGRST301", "PGRST303", "session_expired", "session_not_found"].includes(code)) return prefix + "登录状态可能已过期，请用同一邮箱重新登录。" + diagnostic;
  if (status === 403 || code === "42501") return prefix + "云服务拒绝了当前账号的访问，请联系维护者核对权限。" + diagnostic;
  if (/story-asset-path-invalid|growth-photo-path-invalid/.test(message)) return prefix + "云端附件路径校验失败，请联系维护者检查该账号的附件索引。";
  if (error instanceof TypeError || /failed to fetch|network(error| request failed)|load failed|fetch failed|timed?\s*out/i.test(message)) return prefix + "设备暂时连不上云服务，请切换网络后点“立即同步”。";
  return prefix + "请点“立即同步”重试；若仍失败，可将这条状态提供给维护者。" + diagnostic;
}

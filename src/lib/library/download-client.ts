import { trackA7sEvent } from "@/lib/a7s";

type Format = "pdf" | "zip" | "png";

export async function saveLibraryDownload(
  id: string | undefined, format: Format, token: string | undefined, en: boolean, save: () => void,
) {
  if (!id) return save();
  const props = { format, series_id: id.split("/")[0] };
  trackA7sEvent("library_download_requested", props);
  const authorize = async () => {
    for (let i = 0; i < 2; i++) {
      const response = await fetch("/api/library/download", {
        method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ contentId: id }), signal: AbortSignal.timeout(10000),
      });
      const data = await response.json();
      if (response.ok && data?.initialize) continue;
      if (response.status === 429 && ["rolling", "daily"].includes(data?.reason)) return data;
      if (response.ok && data?.allowed === true) return data;
      break;
    }
    throw Error("unavailable");
  };
  let decision;
  try {
    decision = navigator.locks ? await navigator.locks.request("storybloom-download", authorize) : await authorize();
  } catch {
    trackA7sEvent("library_download_failed", { ...props, stage: "authorize" });
    throw Error(en ? "Cannot check downloads. Allow cookies and try again. Reading and audio remain available."
      : "暂时无法校验下载额度，请确认已允许 Cookie 后重试。仍可在线阅读和听绘本。");
  }
  if (!decision.allowed) {
    trackA7sEvent("library_download_limited", { ...props, reason: decision.reason });
    const minutes = Math.ceil(decision.retryAfter / 60);
    throw Error(en
      ? `Download limit reached (5 books per 5 hours, 10 per day). Try again in ${minutes} min. Reading and audio remain available.`
      : `已达${decision.reason === "daily" ? "每天 10 本" : "5 小时 5 本"}下载上限，约 ${minutes} 分钟后再试。仍可在线阅读和听绘本。`);
  }
  try { save(); }
  catch (error) {
    trackA7sEvent("library_download_failed", { ...props, stage: "save" });
    throw error;
  }
  trackA7sEvent("library_download_started", { ...props, repeat: decision.repeat });
}

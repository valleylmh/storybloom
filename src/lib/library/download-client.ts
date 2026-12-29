import { mediaSignal } from "./media-protection";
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
      if (response.status === 429 && ["rolling", "daily", "day24"].includes(data?.reason)) return data;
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
    const scope = ["account", "anonymous", "device", "ip"].includes(decision.scope)
      ? decision.scope : "anonymous";
    const limited = { ...props, scope, reason: decision.reason };
    trackA7sEvent("library_download_limited", limited);
    if (scope === "device" || scope === "ip") {
      trackA7sEvent(`library_download_${scope}_limited`, limited);
    }
    const label = scope === "ip" ? (en ? "Network" : "当前网络")
      : scope === "device" ? (en ? "Browser" : "当前浏览器") : (en ? "Book" : "当前");
    const period = decision.reason === "rolling" ? (en ? "5 hours" : "5 小时")
      : decision.reason === "daily" ? (en ? "today" : "今日") : (en ? "24 hours" : "24 小时");
    const minutes = Math.ceil(decision.retryAfter / 60);
    throw Error(en
      ? `${label} download limit reached (${period}). Try again in ${minutes} min. Reading and audio remain available.`
      : `${label}已达${period}下载上限，约 ${minutes} 分钟后再试。仍可在线阅读和听绘本。`);
  }
  if (decision.suspicious === true) {
    trackA7sEvent("library_download_suspicious", { ...props, scope: "ip" });
  }
  try { save(); }
  catch (error) {
    trackA7sEvent("library_download_failed", { ...props, stage: "save" });
    throw error;
  }
  trackA7sEvent("library_download_started", { ...props, repeat: decision.repeat });
}

// Browsers exposing Resource Timing status can report a denied media request.
// Direct script downloads have no page SDK and remain server-side only.
export function watchLibraryLimits() {
  if (typeof PerformanceObserver === "undefined" ||
      !PerformanceObserver.supportedEntryTypes?.includes("resource")) return;
  const origins = [window.location.origin, process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL];
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      if ((entry as PerformanceResourceTiming).responseStatus !== 429) continue;
      const url = new URL(entry.name);
      if (!origins.includes(url.origin)) continue;
      const media = mediaSignal(url.pathname);
      if (media) trackA7sEvent("library_media_limited", { kind: media.kind });
    }
  });
  observer.observe({ type: "resource" });
  return () => observer.disconnect();
}

"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import Link from "next/link";
import { useEffect, useState } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function InstallPage() {
  const { t, isEn } = useLocale();
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const display = window.matchMedia("(display-mode: standalone)");
    const sync = () => setInstalled(display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    const ready = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const done = () => { setInstalled(true); setPrompt(null); };
    sync();
    display.addEventListener("change", sync);
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", done);
    return () => {
      display.removeEventListener("change", sync);
      window.removeEventListener("beforeinstallprompt", ready);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  async function install() {
    if (!prompt) return;
    setBusy(true);
    try { await prompt.prompt(); await prompt.userChoice; }
    finally { setPrompt(null); setBusy(false); }
  }
  return <main className="webapp-install">
    <Link href={isEn ? "/en/library" : "/library"}>{t("← 返回绘本馆", "← Back to library")}</Link>
    <img src="/icons/icon-192.png" width="88" height="88" alt={t("StoryBloom 应用图标", "StoryBloom app icon")} />
    <h1>{t("把绘本馆放到主屏幕", "Add the library to your home screen")}</h1>
    <p>{t("轻点图标，像打开 App 一样开始亲子共读。", "Open StoryBloom with one tap for family reading.")}</p>
    {installed ? <p role="status">{t("已在独立应用窗口中打开，或已完成安装。", "StoryBloom is installed or already open in its own window.")}</p> : <>
      {prompt && <button onClick={() => void install().catch(() => {})} disabled={busy}>{busy ? t("正在打开安装窗口…", "Opening installer…") : t("安装 StoryBloom", "Install StoryBloom")}</button>}
      <h2>iPhone / iPad</h2><p>{t("用 Safari 打开本站，点击“分享” → “添加到主屏幕”。若显示“作为 Web App 打开”，请保持开启。", "In Safari, tap Share → Add to Home Screen. Leave Open as Web App on if shown.")}</p>
      <h2>Android</h2><p>{t("用 Chrome 打开本站，点击浏览器菜单中的“安装应用”或“添加到主屏幕”。微信内请先选择在系统浏览器中打开。", "Open the Chrome menu and choose Install app or Add to Home screen. In WeChat, open the system browser first.")}</p>
    </>}
    <h2>{t("更轻快，也更安心", "What works offline")}</h2>
    <p>{t("自动缓存已加载的公共图片和页面静态资源，减少重复下载；断网时显示离线提示页。缓存空间有限，系统也可能自动清理。", "Public images and static files are cached to reduce downloads. Offline, you will see a notice. The system can clear cached files.")}</p>
    <p>{t("这不等于完整绘本离线下载。打开页面、创作、云端同步和在线朗读仍需联网。家庭照片、账号接口和私人页面不会加入应用缓存。", "Opening books, creating stories, syncing and online narration require a connection. The app cache excludes family photos, account requests and private pages.")}</p>
  </main>;
}

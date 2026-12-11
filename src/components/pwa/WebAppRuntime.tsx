"use client";

import { useEffect, useState } from "react";
import { getLibraryAssetOrigin } from "@/lib/library-assets";

export default function WebAppRuntime() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    // Development chunks change continuously; never cache the development server.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      const assetOrigin = getLibraryAssetOrigin();
      const script = assetOrigin ? `/sw.js?assets=${encodeURIComponent(assetOrigin)}` : "/sw.js";
      void navigator.serviceWorker.register(script, { updateViaCache: "none" }).catch(() => {
        // Browsing remains available when storage or registration is denied.
      });
    }
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  return offline ? <div className="webapp-offline" role="status">当前离线 · 创作、登录与在线朗读需恢复网络</div> : null;
}

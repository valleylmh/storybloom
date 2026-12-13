"use client";

import { useEffect } from "react";
import {
  clearLibraryReturnPosition,
  readLibraryHistoryReturnPosition,
  readLibraryReturnPosition,
} from "@/lib/library/navigation";

export default function LibraryScrollRestorer() {
  useEffect(() => {
    let frame = 0;
    let settleTimer = 0;
    let finalTimer = 0;
    const previousScrollRestoration = window.history.scrollRestoration;

    const cancelScheduledRestore = () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (settleTimer) window.clearTimeout(settleTimer);
      if (finalTimer) window.clearTimeout(finalTimer);
      frame = 0;
      settleTimer = 0;
      finalTimer = 0;
    };

    const scheduleRestore = () => {
      const saved = readLibraryReturnPosition();
      const historySaved = readLibraryHistoryReturnPosition();
      const path = window.location.pathname;
      const returnPosition = historySaved?.sourcePathname === path
        ? historySaved
        : saved?.sourcePathname === path && path !== "/library/topics"
          ? saved
          : null;
      if (!returnPosition) return;

      cancelScheduledRestore();
      if (Array.isArray(returnPosition.openSections)) {
        const openSections = new Set(returnPosition.openSections);
        document.querySelectorAll<HTMLDetailsElement>("details[data-library-section]").forEach(section => {
          section.open = openSections.has(section.id);
        });
      }
      window.history.scrollRestoration = "manual";
      const restore = () => {
        if (returnPosition.sourcePathname !== window.location.pathname) return;
        window.scrollTo({
          top: returnPosition.scrollY,
          left: 0,
          behavior: "instant",
        });
      };

      frame = window.requestAnimationFrame(restore);
      settleTimer = window.setTimeout(restore, 120);
      finalTimer = window.setTimeout(() => {
        finalTimer = 0;
        restore();
        if (saved?.capturedAt === returnPosition.capturedAt) clearLibraryReturnPosition(saved.capturedAt);
        window.history.scrollRestoration = previousScrollRestoration;
      }, 420);
    };

    const stopRestoring = () => {
      if (!finalTimer) return;
      cancelScheduledRestore();
      window.history.scrollRestoration = previousScrollRestoration;
    };
    scheduleRestore();
    window.addEventListener("wheel", stopRestoring, { passive: true });
    window.addEventListener("touchstart", stopRestoring, { passive: true });
    window.addEventListener("popstate", scheduleRestore);
    window.addEventListener("pageshow", scheduleRestore);

    return () => {
      cancelScheduledRestore();
      window.removeEventListener("wheel", stopRestoring);
      window.removeEventListener("touchstart", stopRestoring);
      window.removeEventListener("popstate", scheduleRestore);
      window.removeEventListener("pageshow", scheduleRestore);
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  return null;
}

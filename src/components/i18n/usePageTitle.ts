"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

// Next can stream the static route title after a shared page restores its UI language.
export function usePageTitle(title?: string) {
  const pathname = usePathname();
  useEffect(() => {
    if (!title) return;
    const desired = title + " | StoryBloom";
    const apply = () => {
      if (location.pathname === pathname && document.title !== desired) document.title = desired;
    };
    apply();
    // In streamed responses the title may be a direct child of body.
    const observer = new MutationObserver(() => {
      apply();
      observeTitle();
    });
    function observeTitle() {
      observer.disconnect();
      observer.observe(document.head, { childList: true });
      observer.observe(document.body, { childList: true });
      const node = document.querySelector("title");
      if (node) observer.observe(node, { childList: true, characterData: true, subtree: true });
    }
    observeTitle();
    return () => observer.disconnect();
  }, [pathname, title]);
}

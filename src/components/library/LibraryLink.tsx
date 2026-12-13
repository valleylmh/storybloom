"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { clearLibraryReturnPosition, readLibraryReturnPosition, rememberLibraryReturnPosition } from "@/lib/library/navigation";
import styles from "./LibraryNavigation.module.css";

function Pending({ label }: { label?: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return createPortal(
    <div className={styles.pending} role="status" aria-live="polite">
      <span>{label ?? (document.documentElement.lang === "en" ? "Opening…" : "正在打开…")}</span>
    </div>,
    document.body,
  );
}

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate"> & {
  beforeOpen?: () => void;
  href: string;
  remember?: boolean;
  preload?: boolean;
  pendingLabel?: string;
};

const primaryRoutes = new Set(["/library", "/en/library", "/me", "/me/books", "/library/reading"]);
let freshEntry: string | null = null;

function resetEntry() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

// The platform nav stays mounted through loading boundaries. Only consume a
// new link activation, never the browser's Back/Forward or a fragment jump.
export function useEntryScroll(pathname: string) {
  useLayoutEffect(() => {
    if (freshEntry === pathname && !window.location.hash) resetEntry();
    // The library can commit a short loading page before the shelf mounts.
    if (pathname !== "/library") freshEntry = null;
  }, [pathname]);
  useEffect(() => {
    const cancel = () => { freshEntry = null; };
    window.addEventListener("popstate", cancel);
    return () => window.removeEventListener("popstate", cancel);
  }, []);
}

export function useCatalogEntryScroll() {
  useLayoutEffect(() => {
    if (freshEntry !== "/library") return;
    freshEntry = null;
    // Replacing the loading page can move a visible footer used as a scroll anchor.
    if (!window.location.hash) resetEntry();
  }, []);
}

function startEntry(href: string) {
  freshEntry = null;
  if (href.includes("#") || href.includes("?")) return;
  if (!primaryRoutes.has(href) && href !== "/" && href !== "/en" &&
      !/^\/(?:en\/)?library\/(?:topics\/)?[^/]+$/.test(href)) return;
  const saved = readLibraryReturnPosition();
  if (saved?.sourcePathname === href) clearLibraryReturnPosition(saved.capturedAt);
  if (href === window.location.pathname) resetEntry();
  else freshEntry = href;
}

// Next suppresses router prefetch in dev. Warm only one example per route
// template and never enqueue a request for every book in the catalog.
const warmed = new Set<string>();
let queue = Promise.resolve();
function warmDevRoute(href: string) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g") || document.hidden) return;
  const parts = href.split("/");
  const key = primaryRoutes.has(href) ? href
    : parts[1] !== "library" || !parts[2] ? null
    : parts[2] === "topics" ? (parts[3] ? "topic" : "directory")
    : parts[3] ? "reader" : "series";
  if (!key || warmed.has(key) || window.location.pathname === href) return;
  warmed.add(key);
  queue = queue.then(async () => {
    if (document.hidden || window.location.pathname === href) {
      warmed.delete(key);
      return;
    }
    try {
      const response = await fetch(href, {
        method: "HEAD", credentials: "omit", priority: "low", signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) warmed.delete(key);
    } catch {
      warmed.delete(key);
    }
  });
}

/** Preload featured links, and wait for intent on the rest of the shelf. */
export default function LibraryLink({
  href, children, remember, beforeOpen, preload = primaryRoutes.has(href), pendingLabel, ...props
}: Props) {
  const [intent, setIntent] = useState(false);
  const anchor = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development" || !preload) return;
    const delay = href.startsWith("/me") ? 1600 : primaryRoutes.has(href) ? 250
      : href.startsWith("/library/topics") ? 500 : 900;
    const timer = window.setTimeout(() => warmDevRoute(href), delay);
    return () => window.clearTimeout(timer);
  }, [href, preload]);
  return (
    <Link
      {...props}
      ref={anchor}
      href={href}
      prefetch={preload || intent || href === "/" || href === "/en"}
      onMouseEnter={() => setIntent(true)}
      onTouchStart={() => setIntent(true)}
      onFocus={() => setIntent(true)}
      onNavigate={() => {
        startEntry(href);
        if (remember) rememberLibraryReturnPosition(href);
        beforeOpen?.();
        anchor.current?.closest<HTMLDialogElement>("dialog[open]")?.close();
      }}
    >
      {children}
      <Pending label={pendingLabel} />
    </Link>
  );
}

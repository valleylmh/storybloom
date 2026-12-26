import {
  analyticsEnabled,
  GENERATION_METRICS_KEY,
  isHomePath,
  isPublicAnalyticsUrl,
} from "./analytics-consent";

export type A7sEventProps = Record<string, string | number | boolean | undefined>;

export interface A7sFunction {
  (name: "visitor", callback?: (id: string | null) => void): string | null;
  (name: string, props?: Record<string, string | number | boolean>): void;
  q?: unknown[][];
  ready?: number;
}

interface A7sEvent {
  name: string;
  url: string;
  referrer?: string;
  props?: A7sEventProps;
}

declare global {
  interface Window {
    a7s?: A7sFunction;
    storyBloomBeforeSend?: typeof beforeSend;
  }
}

const SITE = "s_8n1jdg5d";
const SCRIPT_ID = "storybloom-a7s";
const GENERATION_EVENTS = new Set(["story_generate_click", "story_generated"]);

export function canTrackVisit() {
  if (typeof window === "undefined" || !window.location || !analyticsEnabled()) return false;
  const { href, pathname, origin } = window.location;
  return isPublicAnalyticsUrl(href || pathname, origin);
}

// A creation changes the landing URL to ?task= or ?book= without leaving
// the document. Only the two anonymous, per-attempt counters survive that change.
export function canTrackGeneration() {
  return typeof window !== "undefined" && isHomePath(window.location?.pathname) && analyticsEnabled();
}

// A7s calls this synchronously for automatic events as well as custom events.
// Both checks matter: the script can outlive the public page during SPA navigation.
export function beforeSend(event: A7sEvent): A7sEvent | null {
  if (GENERATION_EVENTS.has(event.name)) {
    const id = event.props?.generation_id;
    if (!canTrackGeneration() || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return null;
    return {
      name: event.name,
      url: window.location.origin + window.location.pathname,
      props: { generation_id: id, funnel_version: "illustrated_v1" },
    };
  }
  if (!canTrackVisit() || !isPublicAnalyticsUrl(event.url, window.location.origin)) return null;
  if (event.name === "login_completed" || event.name === "story_shared") return null;
  return event;
}

function loadA7s() {
  if (typeof document === "undefined") return;
  window.storyBloomBeforeSend = beforeSend;
  if (window.a7s?.ready || document.getElementById(SCRIPT_ID)) return;

  // Register the queue and privacy hook before the script can read them.
  const queue = ((...args: unknown[]) => {
    if (queue.q && queue.q.length < 50) queue.q.push(args);
    return null;
  }) as A7sFunction;
  queue.q = [];
  window.a7s = queue;
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.async = true;
  script.dataset.site = SITE;
  script.dataset.urlPrivacy = "standard";
  script.dataset.cookieless = "";
  script.dataset.scrollDepth = "";
  script.dataset.outboundLinks = "";
  script.dataset.beforeSend = "storyBloomBeforeSend";
  script.referrerPolicy = "no-referrer";
  script.src = "https://a7s.ai/js/a7s-quality-privacy.js";
  script.onerror = () => {
    script.remove();
    if (window.a7s === queue) delete window.a7s;
  };
  document.head.appendChild(script);
}

export function syncA7s() {
  if (!analyticsEnabled()) {
    if (window.a7s?.q) window.a7s.q.length = 0;
    try {
      for (const key of ["a7s_vid", "a7s_q_" + SITE, GENERATION_METRICS_KEY]) {
        window.localStorage.removeItem(key);
      }
    } catch { /* Storage may be disabled. The live filter still blocks events. */ }
    return;
  }
  if (canTrackVisit()) loadA7s();
}

export function trackA7sEvent(name: string, props?: A7sEventProps): void {
  if (GENERATION_EVENTS.has(name) ? !canTrackGeneration() : !canTrackVisit()) return;
  try {
    if (!window.a7s) loadA7s();
    const cleanProps = Object.fromEntries(
      Object.entries(props ?? {}).filter((entry): entry is [string, string | number | boolean] =>
        entry[1] !== undefined),
    );
    if (Object.keys(cleanProps).length) window.a7s?.(name, cleanProps);
    else window.a7s?.(name);
  } catch {
    // A blocked analytics script must not interrupt reading or creation.
  }
}

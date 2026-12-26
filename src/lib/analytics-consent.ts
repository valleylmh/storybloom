export const ANALYTICS_CONSENT_VERSION = "2026-08" as const;
export const ANALYTICS_CONSENT_STORAGE_KEY =
  "storybloom.analytics-consent.v1";
export const ANALYTICS_CONSENT_EVENT = "storybloom:analytics-consent-change";

export type AnalyticsConsentStatus = "granted" | "denied" | "undecided";

export interface AnalyticsConsentRecord {
  version: typeof ANALYTICS_CONSENT_VERSION;
  status: Exclude<AnalyticsConsentStatus, "undecided">;
  updatedAt: string;
}

export const A7S_IGNORE_KEY = "a7s_ignore";
export const GENERATION_METRICS_KEY = "storybloom:generation-metrics:v1";

// Keep the existing preference key. A fresh browser has no recorded consent.
// In that state only cookieless analytics on eligible pages are enabled.
let sessionOptOut = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getBrowserStorage() {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function parseAnalyticsConsent(value: string | null) {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      !isRecord(parsed) ||
      parsed.version !== ANALYTICS_CONSENT_VERSION ||
      (parsed.status !== "granted" && parsed.status !== "denied") ||
      typeof parsed.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.updatedAt))
    ) {
      return undefined;
    }
    return parsed as unknown as AnalyticsConsentRecord;
  } catch {
    return undefined;
  }
}

export function readAnalyticsConsent(
  storage: Pick<Storage, "getItem"> | undefined = getBrowserStorage(),
): AnalyticsConsentStatus {
  if (!storage || sessionOptOut) return "denied";
  try {
    const raw = storage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (raw == null) return "undecided";
    return parseAnalyticsConsent(raw)?.status ?? "denied";
  } catch {
    // Never treat an unreadable opt-out as a first visit.
    return "denied";
  }
}

export function writeAnalyticsConsent(
  status: AnalyticsConsentRecord["status"],
  options: {
    storage?: Pick<Storage, "setItem">;
    now?: Date;
    dispatch?: (event: Event) => boolean;
  } = {},
) {
  const record: AnalyticsConsentRecord = {
    version: ANALYTICS_CONSENT_VERSION,
    status,
    updatedAt: (options.now || new Date()).toISOString(),
  };
  const storage = options.storage || getBrowserStorage();
  try {
    if (!storage) throw new Error("Storage unavailable");
    storage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify(record));
    sessionOptOut = false;
  } catch {
    if (status === "denied") sessionOptOut = true;
  }
  const dispatch =
    options.dispatch ||
    (typeof window === "undefined"
      ? undefined
      : (event: Event) => window.dispatchEvent(event));
  dispatch?.(
    new CustomEvent(ANALYTICS_CONSENT_EVENT, {
      detail: { status },
    }),
  );
  return record;
}

// Also refresh when a tab returns from the browser back/forward cache.
export function observeAnalyticsPreference(refresh: () => void) {
  function onStorage(event: StorageEvent) {
    if (!event.key || event.key === ANALYTICS_CONSENT_STORAGE_KEY || event.key === A7S_IGNORE_KEY) {
      refresh();
    }
  }
  window.addEventListener(ANALYTICS_CONSENT_EVENT, refresh);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", refresh);
  return () => {
    window.removeEventListener(ANALYTICS_CONSENT_EVENT, refresh);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", refresh);
  };
}

export function isAnalyticsExcluded() {
  try {
    return getBrowserStorage()?.getItem(A7S_IGNORE_KEY) === "true";
  } catch {
    return true;
  }
}

export function analyticsEnabled() {
  return readAnalyticsConsent() !== "denied" && !isAnalyticsExcluded();
}

export function isHomePath(pathname: string) {
  return pathname === "/" || pathname === "/en" || pathname === "/en/";
}

export function isPublicAnalyticsPath(pathname: string) {
  if (isHomePath(pathname)) return true;
  const path = pathname.replace(/^\/en(?=\/)/, "").replace(/\/$/, "");
  if (/^\/library\/(reading|my-books)(?:\/|$)/.test(path)) return false;
  return /^\/library(?:\/[a-z0-9_-]+){0,2}$/.test(path)
    || /^\/inspiration(?:\/\d{4}-\d{2}-\d{2})?$/.test(path)
    || /^\/gifts(?:\/[a-z0-9-]+)?$/.test(path)
    || ["/about", "/skill", "/install", "/privacy", "/child-family-data"].includes(path);
}

export function isPublicAnalyticsUrl(url: string, expectedOrigin?: string) {
  try {
    const parsed = new URL(url, expectedOrigin || "https://storybloom.local");
    if (expectedOrigin && parsed.origin !== expectedOrigin) return false;
    if (!isPublicAnalyticsPath(parsed.pathname)) return false;
    // The editor, saved story and task recovery views share the landing URL.
    if (isHomePath(parsed.pathname)) {
      if (parsed.hash.startsWith("#story-creation")) return false;
      for (const key of parsed.searchParams.keys()) {
        if (!/^(utm_[a-z_]+|gclid|fbclid|msclkid|ref|source|lang)$/.test(key)) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function clearKnownAnalyticsCookies(
  writeCookie: ((value: string) => void) | undefined =
    typeof document === "undefined"
      ? undefined
      : (value) => {
          document.cookie = value;
        },
) {
  if (!writeCookie) return;
  ["_clck", "_clsk"].forEach((name) => {
    try {
      writeCookie(`${name}=; Max-Age=0; Path=/; SameSite=Lax`);
    } catch {
      // Cookie access may be blocked. Analysis still stays disabled because
      // the scripts and events are independently gated by consent.
    }
  });
}

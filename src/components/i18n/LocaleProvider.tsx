"use client";

import { usePageTitle } from "@/components/i18n/usePageTitle";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import {
  DEFAULT_LOCALE,
  isEnglishPathname,
  LOCALE_STORAGE_KEY,
  parseLocale,
  persistLocale,
  readStoredLocale,
  translateLocale,
  type AppLocale,
} from "@/lib/i18n/locale";

export type LocaleContextValue = {
  locale: AppLocale;
  isEn: boolean;
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (zh: string, en: string) => string;
};

const FALLBACK_CONTEXT: LocaleContextValue = {
  locale: DEFAULT_LOCALE,
  isEn: false,
  setLocale: () => undefined,
  toggleLocale: () => undefined,
  t: (zh) => zh,
};

const sharedTitles: Record<string, [string, string]> = {
  "/login": ["登录", "Sign in"],
  "/me": ["我的家庭成长记录", "Family moments"],
  "/me/growth": ["成长记录", "Growth moments"],
  "/me/books": ["我的绘本", "My books"],
  "/me/characters": ["家庭角色", "Family characters"],
  "/me/settings": ["我的与设置", "Me & settings"],
  "/family": ["家庭角色库", "Family library"],
  "/privacy": ["隐私与数据说明", "Privacy and data"],
  "/child-family-data": ["儿童与家庭数据说明", "Children and family data"],
  "/install": ["添加到主屏幕", "Add to Home Screen"],
  "/library/reading": ["阅读记录与收藏", "History & favorites"],
  "/library/paper-preview": ["立体绘本样板", "Flipbook preview"],
  "/gifts": ["精品绘本", "Gift books"],
};

// Static translations have their own URL. Shared tools and readers use the saved choice.
function routeLocale(pathname: string): AppLocale | null {
  if (isEnglishPathname(pathname)) return "en";
  if (["/", "/about", "/skill", "/library/topics", "/inspiration"].includes(pathname) ||
      pathname.startsWith("/library/topics/")) return "zh";
  return null;
}

const LocaleContext = createContext<LocaleContextValue>(FALLBACK_CONTEXT);

export default function LocaleProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  // Keep initial render deterministic between SSR and first client paint.
  const [locale, setLocaleState] = useState<AppLocale>(() =>
    isEnglishPathname(pathname) ? "en" : DEFAULT_LOCALE,
  );
  const lastPathnameRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    persistLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((current) => {
      const next: AppLocale = current === "en" ? "zh" : "en";
      persistLocale(next);
      return next;
    });
  }, []);

  // Restore the matching language on history navigation, too.
  useEffect(() => {
    const pathChanged = lastPathnameRef.current !== pathname;
    lastPathnameRef.current = pathname;

    const params = new URLSearchParams(window.location.search);
    const readerLanguage = /^\/library\/[^/]+\/[^/]+$/.test(pathname)
      ? parseLocale(params.get("listen") ?? params.get("lang"))
      : null;
    const fixed = readerLanguage ?? routeLocale(pathname);
    if (fixed) {
      if (pathChanged) {
        setLocale(fixed);
      }
      hydratedRef.current = true;
      return;
    }

    if (!hydratedRef.current) {
      hydratedRef.current = true;
      const stored = readStoredLocale();
      if (stored) {
        setLocaleState(stored);
      }
    }
  }, [pathname, setLocale]);

  usePageTitle(sharedTitles[pathname]?.[locale === "en" ? 1 : 0]);

  // Keep <html lang> aligned with the active UI locale.
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    }
  }, [locale, pathname]);

  // Sync manual locale changes across open tabs.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== LOCALE_STORAGE_KEY || routeLocale(pathname)) return;
      const next = parseLocale(event.newValue);
      if (next) {
        setLocaleState(next);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [pathname]);

  const t = useCallback(
    (zh: string, en: string) => translateLocale(locale, zh, en),
    [locale],
  );

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      isEn: locale === "en",
      setLocale,
      toggleLocale,
      t,
    }),
    [locale, setLocale, toggleLocale, t],
  );

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

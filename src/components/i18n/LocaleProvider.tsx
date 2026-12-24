"use client";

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

  // Sync automatically to "en" when navigating to /en or /en/*,
  // and hydrate persisted choice on first mount for non-/en interactive routes.
  useEffect(() => {
    const pathChanged = lastPathnameRef.current !== pathname;
    lastPathnameRef.current = pathname;

    if (isEnglishPathname(pathname)) {
      if (pathChanged) {
        setLocaleState("en");
        persistLocale("en");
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
  }, [pathname]);

  // Keep <html lang> aligned with the active UI locale.
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    }
  }, [locale, pathname]);

  // Sync manual locale changes across open tabs.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== LOCALE_STORAGE_KEY) return;
      const next = parseLocale(event.newValue);
      if (next) {
        setLocaleState(next);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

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

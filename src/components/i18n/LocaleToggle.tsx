"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLocale } from "@/components/i18n/LocaleProvider";
import type { AppLocale } from "@/lib/i18n/locale";
import styles from "./LocaleToggle.module.css";

export type LocaleToggleVariant = "pill" | "compact" | "inline" | "desktopDock";

const EN_TO_ZH_ROUTE: Record<string, string> = {
  "/en": "/",
  "/en/library": "/library",
  "/en/library/topics": "/library/topics",
  "/en/skill": "/skill",
  "/en/about": "/about",
  "/en/inspiration": "/inspiration",
};

export default function LocaleToggle({
  variant = "pill",
  className,
  onLocaleChange,
}: {
  variant?: LocaleToggleVariant;
  className?: string;
  onLocaleChange?: (next: AppLocale) => void;
}) {
  const { locale, isEn, setLocale } = useLocale();
  const pathname = usePathname() || "/";
  const router = useRouter();

  const variantClass =
    variant === "compact"
      ? styles.compact
      : variant === "inline"
        ? styles.inline
        : variant === "desktopDock"
          ? styles.desktopDock
          : "";

  const handleToggle = () => {
    const next: AppLocale = locale === "en" ? "zh" : "en";
    setLocale(next);
    onLocaleChange?.(next);
    if (next === "en" && pathname === "/library") {
      router.push("/en/library" + window.location.search + window.location.hash);
    } else if (next === "zh" && EN_TO_ZH_ROUTE[pathname]) {
      router.push(EN_TO_ZH_ROUTE[pathname] + window.location.search + window.location.hash);
    }
  };

  return (
    <div
      className={`${styles.root} ${variantClass}${className ? ` ${className}` : ""}`}
    >
      <button
        type="button"
        className={styles.toggleBtn}
        onClick={handleToggle}
        aria-label={
          isEn
            ? "Switch interface language to Chinese (当前英文)"
            : "切换界面语言为英文 (Switch to English)"
        }
        title={isEn ? "切换为中文界面" : "Switch to English UI"}
        data-locale={locale}
      >
        {/* Use <b> instead of <span> so LibraryHome mobile nav rules targeting `span` never hide labels. */}
        <b className={`${styles.item}${!isEn ? ` ${styles.itemActive}` : ""}`}>
          中
        </b>
        <i className={styles.sep} aria-hidden="true">
          /
        </i>
        <b className={`${styles.item}${isEn ? ` ${styles.itemActive}` : ""}`}>
          EN
        </b>
      </button>
    </div>
  );
}

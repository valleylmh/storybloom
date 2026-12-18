"use client";

import type { ComponentProps, ReactNode } from "react";
import Link from "@/components/library/LibraryLink";
import { useLocale } from "@/components/i18n/LocaleProvider";
import type { AppLocale } from "@/lib/i18n/locale";

export function LocalizedText({
  zh,
  en,
}: {
  zh: ReactNode;
  en: ReactNode;
}) {
  const { isEn } = useLocale();
  return <>{isEn ? en : zh}</>;
}

export function LocaleSwitchLink({
  targetLocale,
  onClick,
  ...props
}: ComponentProps<typeof Link> & {
  targetLocale: AppLocale;
}) {
  const { setLocale } = useLocale();
  return (
    <Link
      {...props}
      onClick={(event) => {
        setLocale(targetLocale);
        onClick?.(event);
      }}
    />
  );
}

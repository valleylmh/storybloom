"use client";

import { useEffect } from "react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useSearchParams } from "next/navigation";
import { sanitizeReturnTo } from "@/lib/auth/return-to";
import LoginPanel from "./LoginPanel";

export default function LoginEntry() {
  const params = useSearchParams();
  const mode = params.get("mode");
  const lang = params.get("lang");
  const { locale, setLocale } = useLocale();
  const chosen = lang === "zh" || lang === "en" ? lang : locale;
  useEffect(() => {
    if (chosen !== locale) setLocale(chosen);
  }, [chosen, locale, setLocale]);
  return <LoginPanel
    next={sanitizeReturnTo(params.get("next"), chosen === "en" ? "/en" : "/")}
    initialMode={mode === "signup" || mode === "code" || mode === "reset" ? mode : "signin"}
    locale={chosen}
  />;
}

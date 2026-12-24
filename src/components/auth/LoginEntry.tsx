"use client";

import { useSearchParams } from "next/navigation";
import { sanitizeReturnTo } from "@/lib/auth/return-to";
import LoginPanel from "./LoginPanel";

export default function LoginEntry() {
  const params = useSearchParams();
  const mode = params.get("mode");
  const lang = params.get("lang");
  return <LoginPanel
    next={sanitizeReturnTo(params.get("next"))}
    initialMode={mode === "signup" || mode === "code" || mode === "reset" ? mode : "signin"}
    locale={lang === "zh" || lang === "en" ? lang : undefined}
  />;
}

import type { Metadata } from "next";
import LoginPanel from "@/components/auth/LoginPanel";
import type { LoginModalMode } from "@/components/auth/AuthProvider";
import type { AuthLocale } from "@/lib/auth/auth-copy";
import { sanitizeReturnTo } from "@/lib/auth/return-to";

export const metadata: Metadata = {
  title: "登录 | StoryBloom",
  robots: { index: false, follow: true },
};

function parseMode(value: string | undefined): LoginModalMode {
  if (value === "signup" || value === "code" || value === "reset") return value;
  return "signin";
}

function parseLocale(value: string | undefined): AuthLocale | undefined {
  if (value === "en" || value === "zh") return value;
  return undefined;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string | string[];
    mode?: string | string[];
    lang?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const requestedNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const requestedMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const requestedLang = Array.isArray(params.lang) ? params.lang[0] : params.lang;
  const next = sanitizeReturnTo(requestedNext);

  return (
    <main className="family-page family-centered">
      <LoginPanel
        next={next}
        initialMode={parseMode(requestedMode)}
        locale={parseLocale(requestedLang)}
      />
    </main>
  );
}

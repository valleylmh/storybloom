"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react";
import { detectAuthLocale, getAuthCopy, type AuthLocale } from "@/lib/auth/auth-copy";
import type { LoginModalMode } from "./AuthProvider";
import AuthFormCard from "./AuthFormCard";

export type LoginPanelVariant = "default" | "family";

export default function LoginPanel({
  next = "/",
  variant = "default",
  locale,
  initialMode = "signin",
}: {
  next?: string;
  variant?: LoginPanelVariant;
  locale?: AuthLocale;
  initialMode?: LoginModalMode;
}) {
  const pathname = usePathname();
  const resolvedLocale = detectAuthLocale(pathname, locale);
  const copy = getAuthCopy(resolvedLocale);
  const family = variant === "family";
  const homeHref = resolvedLocale === "en" ? "/en" : "/";

  return (
    <section className="family-login-shell" lang={resolvedLocale === "en" ? "en" : "zh-CN"}>
      <div className="family-login">
        <Link href={homeHref} className="family-back">
          <ArrowLeft /> {copy.backHome}
        </Link>
        <Link href={homeHref} className="family-login-brand">
          StoryBloom<span>{family ? copy.brandFamily : copy.brandDefault}</span>
        </Link>
        <p className="family-kicker">
          {family ? copy.kickerFamily : copy.kickerDefault}
        </p>
        <h1>
          {family ? (
            <>
              {copy.titleFamilyLine1}
              <br />
              {copy.titleFamilyLine2}
            </>
          ) : (
            <>
              {copy.titleDefaultLine1}
              <br />
              {copy.titleDefaultLine2}
            </>
          )}
        </h1>
        <p>{family ? copy.descFamily : copy.descDefault}</p>

        <AuthFormCard
          surface="page"
          next={next}
          variant={variant}
          locale={resolvedLocale}
          initialMode={initialMode}
        />

        <small className="family-privacy">
          <span>{copy.privacyBadge}</span>
          {copy.privacyNote}
        </small>
      </div>
      <aside className="family-login-visual" aria-hidden="true">
        <div className="family-orbit family-orbit-one" />
        <div className="family-orbit family-orbit-two" />
        <div className="family-portrait family-portrait-child">
          <span>{copy.portraitChild}</span>
        </div>
        <div className="family-portrait family-portrait-parent">
          <span>{copy.portraitParent}</span>
        </div>
        <div className="family-portrait family-portrait-pet">
          <span>{copy.portraitPet}</span>
        </div>
        <div className="family-visual-copy">
          <p>{family ? copy.visualEyebrowFamily : copy.visualEyebrowDefault}</p>
          <strong>
            {family ? (
              <>
                {copy.visualTitleFamily1}
                <br />
                {copy.visualTitleFamily2}
              </>
            ) : (
              <>
                {copy.visualTitleDefault1}
                <br />
                {copy.visualTitleDefault2}
              </>
            )}
          </strong>
        </div>
      </aside>
    </section>
  );
}

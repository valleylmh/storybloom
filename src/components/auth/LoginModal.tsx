"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { X } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { detectAuthLocale, getAuthCopy } from "@/lib/auth/auth-copy";
import AuthFormCard from "./AuthFormCard";
import styles from "./AuthForms.module.css";

export default function LoginModal() {
  const { loginModal, closeLoginModal } = useAuth();
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDivElement>(null);
  const { locale: appLocale } = useLocale();
  const resolvedLocale = detectAuthLocale(pathname, loginModal.locale ?? appLocale);
  const copy = getAuthCopy(resolvedLocale);

  useEffect(() => {
    if (!loginModal.open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLoginModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [loginModal.open, closeLoginModal]);

  if (!loginModal.open) return null;

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeLoginModal();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-label={loginModal.title || copy.modalTitleSignIn}
      >
        <button
          type="button"
          className={styles.modalClose}
          aria-label={copy.closeDialog}
          onClick={closeLoginModal}
        >
          <X size={18} weight="bold" />
        </button>

        <AuthFormCard
          key={`${loginModal.mode || "signin"}-${loginModal.variant || "default"}-${resolvedLocale}`}
          surface="modal"
          next={loginModal.next || pathname || "/"}
          variant={loginModal.variant || "default"}
          locale={resolvedLocale}
          initialMode={loginModal.mode || "signin"}
          modalTitle={loginModal.title}
          modalSubtitle={loginModal.subtitle}
          onSuccess={closeLoginModal}
        />
      </div>
    </div>
  );
}

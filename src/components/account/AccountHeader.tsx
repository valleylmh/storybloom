"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  DeviceMobile,
  SignIn,
  SignOut,
  UserCircle,
} from "@phosphor-icons/react";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import { buildLoginPath } from "@/lib/auth/return-to";
import styles from "./Account.module.css";

function getPageTitle(pathname: string, isEn: boolean) {
  if (pathname === "/me/read") return isEn ? "My Books" : "我的绘本";
  if (pathname.startsWith("/me/books")) return isEn ? "My Books" : "我的绘本";
  if (pathname.startsWith("/me/growth")) return isEn ? "Moments" : "成长记录";
  if (pathname.startsWith("/me/characters")) {
    return isEn ? "Family Characters" : "家庭角色";
  }
  if (pathname.startsWith("/me/settings")) {
    return isEn ? "Me & Settings" : "我的与设置";
  }
  if (pathname.startsWith("/me/inspiration")) {
    return isEn ? "Daily Ideas" : "今日灵感";
  }
  return isEn ? "Moments" : "成长记录";
}

export default function AccountHeader() {
  const pathname = usePathname();
  const { isEn, t } = useLocale();
  const { session, loading, signOut, openLoginModal } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = getPageTitle(pathname, isEn);
  const hideOnMobileTopTab = pathname === "/me/settings" || pathname === "/me";
  const isGrowthDetail = pathname.startsWith("/me/growth/");
  const mobileBackHref = isGrowthDetail
    ? "/me"
    : !hideOnMobileTopTab
      ? "/me/settings"
      : null;

  async function handleSignOut() {
    setBusy(true);
    setError("");
    try {
      await signOut();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("退出失败，请稍后重试", "Sign-out failed. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <header
      className={`${styles.header} ${
        hideOnMobileTopTab ? styles.headerHideOnMobileSettings : ""
      }`}
    >
      <div className={styles.headerCopy}>
        {mobileBackHref ? (
          <Link
            href={mobileBackHref}
            className={styles.mobileBackLink}
            aria-label={
              isGrowthDetail
                ? t("返回成长记录", "Back to Moments")
                : t("返回我的", "Back to Me")
            }
          >
            <ArrowLeft size={20} weight="bold" aria-hidden="true" />
          </Link>
        ) : null}
        <p className={styles.headerEyebrow}>STORYBLOOM FAMILY</p>
        <h1>{title}</h1>
      </div>
      <div className={styles.headerRight}>
        <div className={styles.headerActions}>
          <div className={styles.identity}>
            <span className={styles.identityIcon}>
              {session ? <UserCircle size={22} /> : <DeviceMobile size={21} />}
            </span>
            <span className={styles.identityCopy}>
              <span>
                {session
                  ? t("登录邮箱", "Signed-in email")
                  : t("当前设备", "This device")}
              </span>
              <strong>
                {loading
                  ? t("正在读取账户状态", "Checking account…")
                  : session?.user.email || t("本地浏览器资料", "Local browser profile")}
              </strong>
            </span>
          </div>
          {!loading && session ? (
            <button
              type="button"
              className={styles.headerButton}
              disabled={busy}
              onClick={() => void handleSignOut()}
            >
              <SignOut size={15} /> {busy ? t("退出中", "Signing out") : t("退出", "Sign out")}
            </button>
          ) : !loading && pathname !== "/me/characters" ? (
            <Link
              className={styles.headerButton}
              href={buildLoginPath(pathname)}
              onClick={(event) => openLoginModalFromLink(event, openLoginModal)}
            >
              <SignIn size={15} /> {t("登录", "Sign in")}
            </Link>
          ) : null}
        </div>
        {error ? <p className={styles.headerError}>{error}</p> : null}
      </div>
    </header>
  );
}

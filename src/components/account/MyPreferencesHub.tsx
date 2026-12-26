"use client";

import { useEffect, useState } from "react";
import Link from "@/components/layout/NavigationLink";
import {
  ArrowSquareOut,
  Books,
  CaretRight,
  ClockCounterClockwise,
  DeviceMobile,
  DeviceMobileCamera,
  Globe,
  Info,
  Lightbulb,
  ShieldCheck,
  SignIn,
  SignOut,
  UserCircle,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useLocale } from "@/components/i18n/LocaleProvider";
import LocaleToggle from "@/components/i18n/LocaleToggle";
import { useAuth } from "@/hooks/useAuth";
import { buildLoginPath } from "@/lib/auth/return-to";
import { PROJECT_REPOSITORY } from "@/lib/seo";
import { useMeSettingsSection } from "./MeSettingsLayout";
import styles from "./MyPreferencesHub.module.css";

export default function MyPreferencesHub() {
  const { isEn, t } = useLocale();
  const { session, loading, signOut, openLoginModal } = useAuth();
  const { openDataSection } = useMeSettingsSection();
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  const handleProtectedCharactersClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
  ) => {
    if (!loading && !session) {
      openLoginModalFromLink(event, openLoginModal, {
        variant: "family",
        next: "/me/characters",
        locale: isEn ? "en" : "zh",
      });
    }
  };

  useEffect(() => {
    if (!aboutOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAboutOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [aboutOpen]);

  async function handleSignOut() {
    setSignOutBusy(true);
    try {
      await signOut();
    } finally {
      setSignOutBusy(false);
    }
  }

  const desktopQuickLinks = [
    {
      href: "/me/books",
      title: t("我的绘本", "My Picture Books"),
      description: t(
        "管理已生成与保存的专属绘本作品，随时翻开或听书",
        "Read, rename, and listen to your custom stories anytime",
      ),
      icon: Books,
    },
    {
      href: "/me/characters",
      title: t("家庭角色与声音", "Family Characters & Voices"),
      description: t(
        "管理家庭成员形象、照片与专属克隆朗读声音",
        "Manage family members, photos, and cloned narration voices",
      ),
      icon: UsersThree,
    },
    {
      href: "/library/reading",
      title: t("阅读记录与收藏", "Reading History & Favorites"),
      description: t(
        "继续未读完的绘本，随时查看收藏书单",
        "Resume recent picture books and browse saved favorites",
      ),
      icon: ClockCounterClockwise,
    },
    {
      href: "/me/inspiration",
      title: t("今日灵感", "Daily Story Ideas"),
      description: t(
        "发现适合今晚亲子共读的日常创作灵感",
        "Fresh everyday prompts for tonight's storytime",
      ),
      icon: Lightbulb,
    },
    {
      href: "/privacy",
      title: t("隐私与数据说明", "Privacy & Child Data"),
      description: t(
        "了解儿童与家庭数据的本地及云端存储边界",
        "See how family and children's data stays private",
      ),
      icon: ShieldCheck,
    },
  ];

  const mobileSpaceRows = [
    {
      href: "/me/books",
      title: t("我的绘本", "My Picture Books"),
      icon: Books,
      tint: styles.tintAmber,
    },
    {
      href: "/me/characters",
      title: t("家庭角色与声音", "Family Characters & Voices"),
      icon: UsersThree,
      tint: styles.tintCoral,
    },
    {
      href: "/library/reading",
      title: t("阅读记录与收藏", "Reading History & Favorites"),
      icon: ClockCounterClockwise,
      tint: styles.tintTeal,
    },
    {
      href: "/me/inspiration",
      title: t("今日灵感", "Daily Story Ideas"),
      icon: Lightbulb,
      tint: styles.tintGold,
    },
  ];

  return (
    <div className={styles.hub}>
      {/* Desktop (>= 681px): spacious 3x2 card paired with full Data & Privacy panel below */}
      <section
        className={`${styles.card} ${styles.desktopOnly}`}
        aria-label={t("常用功能与偏好", "Quick Access & Preferences")}
      >
        <header className={styles.head}>
          <p className={styles.eyebrow}>{t("QUICK ACCESS", "QUICK ACCESS")}</p>
          <h2>{t("常用功能", "Quick Access")}</h2>
        </header>

        <div className={styles.quickGrid}>
          {desktopQuickLinks.filter(item => process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" || item.href !== "/me/inspiration").map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={styles.quickLink}
                onClick={
                  item.href === "/me/characters"
                    ? handleProtectedCharactersClick
                    : undefined
                }
              >
                <span className={styles.quickIcon} aria-hidden="true">
                  <Icon size={20} weight="duotone" />
                </span>
                <span className={styles.quickCopy}>
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </span>
                <CaretRight
                  size={16}
                  weight="bold"
                  className={styles.quickArrow}
                  aria-hidden="true"
                />
              </Link>
            );
          })}

          <div className={styles.langRow}>
            <span className={styles.quickIcon} aria-hidden="true">
              <Globe size={20} weight="duotone" />
            </span>
            <span className={styles.quickCopy}>
              <strong>{t("界面语言", "Language")}</strong>
              <span>{t("中文 / English", "Chinese / English")}</span>
            </span>
            <LocaleToggle variant="pill" />
          </div>
        </div>
      </section>

      {/* Mobile (<= 680px): clean native-App grouped inset lists fitting ~1 screen */}
      <div className={styles.mobileOnly}>
        <section
          className={styles.mobileProfileCard}
          aria-label={t("账户状态", "Account")}
        >
          <div className={styles.mobileProfileMain}>
            <span
              className={`${styles.mobileAvatar} ${
                session ? styles.mobileAvatarSignedIn : ""
              }`}
              aria-hidden="true"
            >
              {session ? (
                <UserCircle size={26} weight="duotone" />
              ) : (
                <DeviceMobile size={24} weight="duotone" />
              )}
            </span>
            <div className={styles.mobileProfileCopy}>
              <strong>
                {loading
                  ? t("正在读取账户…", "Checking account…")
                  : session?.user.email || t("本地使用中", "Local mode")}
              </strong>
              <span>
                {session
                  ? t("已开启云端自动同步", "Cloud sync is active")
                  : t(
                      "登录以跨设备同步绘本与成长记录",
                      "Sign in to sync books & moments",
                    )}
              </span>
            </div>
          </div>
          {!loading && session ? (
            <button
              type="button"
              className={styles.mobileSignOutBtn}
              disabled={signOutBusy}
              onClick={() => void handleSignOut()}
            >
              <SignOut size={14} weight="bold" aria-hidden="true" />
              <span>{signOutBusy ? t("退出中", "…") : t("退出", "Out")}</span>
            </button>
          ) : !loading ? (
            <Link
              href={buildLoginPath("/me/settings")}
              className={styles.mobileSignInBtn}
              onClick={(event) => openLoginModalFromLink(event, openLoginModal)}
            >
              <SignIn size={14} weight="bold" aria-hidden="true" />
              <span>{t("登录", "Sign in")}</span>
            </Link>
          ) : null}
        </section>

        <section
          className={styles.mobileListGroup}
          aria-label={t("我的空间", "My Space")}
        >
          {mobileSpaceRows.filter(item => process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" || item.href !== "/me/inspiration").map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={styles.mobileListRow}
                onClick={
                  item.href === "/me/characters"
                    ? handleProtectedCharactersClick
                    : undefined
                }
              >
                <span
                  className={`${styles.mobileRowIcon} ${item.tint}`}
                  aria-hidden="true"
                >
                  <Icon size={19} weight="duotone" />
                </span>
                <span className={styles.mobileRowTitle}>{item.title}</span>
                <CaretRight
                  size={15}
                  weight="bold"
                  className={styles.mobileRowChevron}
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </section>

        <section
          className={styles.mobileListGroup}
          aria-label={t("偏好与系统", "Preferences & System")}
        >
          <div className={styles.mobileListRow}>
            <span
              className={`${styles.mobileRowIcon} ${styles.tintSlate}`}
              aria-hidden="true"
            >
              <Globe size={19} weight="duotone" />
            </span>
            <span className={styles.mobileRowTitle}>
              {t("界面语言", "Language")}
            </span>
            <LocaleToggle variant="compact" />
          </div>

          <button
            type="button"
            className={styles.mobileListRow}
            onClick={openDataSection}
          >
            <span
              className={`${styles.mobileRowIcon} ${styles.tintSage}`}
              aria-hidden="true"
            >
              <ShieldCheck size={19} weight="duotone" />
            </span>
            <span className={styles.mobileRowTitle}>
              {t("数据、同步与隐私管理", "Data, Sync & Privacy")}
            </span>
            <CaretRight
              size={15}
              weight="bold"
              className={styles.mobileRowChevron}
              aria-hidden="true"
            />
          </button>

          <Link href="/install" className={styles.mobileListRow}>
            <span
              className={`${styles.mobileRowIcon} ${styles.tintBlue}`}
              aria-hidden="true"
            >
              <DeviceMobileCamera size={19} weight="duotone" />
            </span>
            <span className={styles.mobileRowTitle}>
              {t("添加到主屏幕", "Add to Home Screen")}
            </span>
            <CaretRight
              size={15}
              weight="bold"
              className={styles.mobileRowChevron}
              aria-hidden="true"
            />
          </Link>

          <button
            type="button"
            className={styles.mobileListRow}
            onClick={() => setAboutOpen(true)}
          >
            <span
              className={`${styles.mobileRowIcon} ${styles.tintWarm}`}
              aria-hidden="true"
            >
              <Info size={19} weight="duotone" />
            </span>
            <span className={styles.mobileRowTitle}>
              {t("关于 StoryBloom", "About StoryBloom")}
            </span>
            <CaretRight
              size={15}
              weight="bold"
              className={styles.mobileRowChevron}
              aria-hidden="true"
            />
          </button>
        </section>

        <footer className={styles.mobileFoot}>
          <div className={styles.mobileFootLinks}>
            <Link href="/privacy">{t("隐私政策", "Privacy")}</Link>
            <span aria-hidden="true">·</span>
            <Link href="/child-family-data">
              {t("儿童与家庭数据", "Child & Family Data")}
            </Link>
          </div>
          <p className={styles.mobileFootCopy}>
            &copy; {new Date().getFullYear()} StoryBloom
          </p>
        </footer>
      </div>

      {aboutOpen ? (
        <div
          className={styles.aboutBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setAboutOpen(false);
          }}
        >
          <section
            className={styles.aboutDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="about-storybloom-title"
          >
            <header className={styles.aboutHeader}>
              <div>
                <h2 id="about-storybloom-title">
                  {t("关于 StoryBloom", "About StoryBloom")}
                </h2>
                <p>
                  {t(
                    "把身边的小事，写成陪孩子共读的双语绘本。",
                    "Bilingual picture books for everyday family reading.",
                  )}
                </p>
              </div>
              <button
                type="button"
                className={styles.aboutCloseBtn}
                onClick={() => setAboutOpen(false)}
                aria-label={t("关闭", "Close")}
              >
                <X size={18} weight="bold" aria-hidden="true" />
              </button>
            </header>

            <div className={styles.aboutBody}>
              <p>
                {t(
                  "StoryBloom 是由 valleylmh 维护的开源家庭绘本项目。家长可以把孩子的成长小事做成专属绘本，也可以在绘本馆挑一本中英双语故事，睡前和孩子一起听。",
                  "StoryBloom is an open-source family storybook project maintained by valleylmh. Turn everyday memories into custom picture books or listen to Chinese-English stories together at bedtime.",
                )}
              </p>
              <p>
                {t(
                  "创作时由 AI 根据家长想法生成图文，记录真实经历时家长可先确认事实；家庭声音克隆采用单独录音授权，家庭数据边界清晰可控。",
                  "Stories are illustrated and written with AI from your prompt, with parent fact-confirmation for real memories and separate recording consent for cloned family voices.",
                )}
              </p>
              <div className={styles.aboutLinks}>
                <a
                  href={PROJECT_REPOSITORY}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.aboutLinkItem}
                >
                  <span>{t("查看开源项目 (GitHub)", "View open-source project")}</span>
                  <ArrowSquareOut size={15} aria-hidden="true" />
                </a>
                <a
                  href={`${PROJECT_REPOSITORY}/issues`}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.aboutLinkItem}
                >
                  <span>{t("反馈问题或建议新书", "Report an issue or suggest a book")}</span>
                  <ArrowSquareOut size={15} aria-hidden="true" />
                </a>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

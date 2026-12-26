"use client";

import Link from "@/components/layout/NavigationLink";
import { usePathname } from "next/navigation";
import {
  Books,
  GearSix,
  Lightbulb,
  TreeStructure,
  UsersThree,
} from "@phosphor-icons/react";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import styles from "./Account.module.css";

const NAV_ITEMS = [
  { href: "/me", zh: "成长记录", en: "Moments", icon: TreeStructure, exact: true },
  { href: "/me/books", zh: "我的绘本", en: "My Books", icon: Books },
  { href: "/me/characters", zh: "家庭角色", en: "Characters", icon: UsersThree },
  { href: "/me/inspiration", zh: "今日灵感", en: "Daily Ideas", icon: Lightbulb, exact: true },
  { href: "/me/settings", zh: "我的与设置", en: "Me & Settings", icon: GearSix },
];

export default function AccountSidebar() {
  const pathname = usePathname();
  const { isEn, t } = useLocale();
  const { session, loading, openLoginModal } = useAuth();

  return (
    <aside className={styles.sidebar}>
      <Link href={isEn ? "/en" : "/"} className={styles.brand}>
        StoryBloom
        <small>{t("我的家庭", "My Family")}</small>
      </Link>
      <nav className={styles.nav} aria-label={t("个人中心导航", "Family account navigation")}>
        {NAV_ITEMS.filter(item => process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" || item.href !== "/me/inspiration").map((item) => {
          const active = item.exact
            ? pathname === item.href || (item.href === "/me" && pathname.startsWith("/me/growth"))
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          const label = isEn ? item.en : item.zh;
          return (
            <Link
              href={item.href}
              className={`${styles.navItem} ${active ? styles.navItemActive : ""}`}
              aria-current={active ? "page" : undefined}
              key={item.href}
              onClick={
                item.href === "/me/characters"
                  ? (event) => {
                      if (!loading && !session) {
                        openLoginModalFromLink(event, openLoginModal, {
                          variant: "family",
                          next: "/me/characters",
                          locale: isEn ? "en" : "zh",
                        });
                      }
                    }
                  : undefined
              }
            >
              <Icon size={18} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
      <div className={styles.sidebarNote}>
        <strong>{t("家庭记录", "Family Archive")}</strong>
        <span>
          {t(
            "登录后自动同步，离线时可查看设备缓存。语言、同步与数据管理请前往“我的与设置”。",
            "Sign in to sync automatically across devices. Manage language, sync, and privacy in Me & Settings.",
          )}
        </span>
      </div>
    </aside>
  );
}

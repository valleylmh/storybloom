"use client";

import Link, { useEntryScroll } from "@/components/library/LibraryLink";
import { usePathname } from "next/navigation";
import { Books, CalendarDots, MagicWand, UserCircle } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import LocaleToggle from "@/components/i18n/LocaleToggle";
import LibraryBookAgent, {
  AiBotIcon,
  BOOK_AGENT_OPEN_EVENT,
} from "@/components/library/LibraryBookAgent";
import { isEnglishPathname } from "@/lib/i18n/locale";

function isReaderDetail(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "en") parts.shift();
  return parts[0] === "library" && parts.length >= 3 && parts[1] !== "topics";
}

export default function FamilyPlatformNav() {
  const pathname = usePathname() || "/";
  const { isEn } = useLocale();
  useEntryScroll(pathname);
  if (
    isReaderDetail(pathname) ||
    pathname.startsWith("/s/") ||
    pathname.startsWith("/auth/") ||
    pathname === "/login"
  ) {
    return null;
  }

  const onEnglishRoute = isEnglishPathname(pathname);
  const isLibraryIndex = pathname === "/library" || pathname === "/en/library";
  const libraryHref = onEnglishRoute ? "/en/library" : "/library";
  const createHref = onEnglishRoute ? "/en#story-creation" : "/#story-creation";

  const leftItems = [
    {
      href: libraryHref,
      label: isEn ? "Library" : "绘本馆",
      icon: Books,
      active:
        pathname.startsWith("/library") || pathname.startsWith("/en/library"),
    },
    {
      href: createHref,
      label: isEn ? "Create" : "创作",
      icon: MagicWand,
      active: pathname === "/" || pathname === "/en",
    },
  ];

  const rightItems = [
    {
      href: "/me",
      label: isEn ? "Moments" : "成长",
      icon: CalendarDots,
      active: pathname === "/me" || pathname.startsWith("/me/growth"),
    },
    {
      href: "/me/settings",
      label: isEn ? "Me" : "我的",
      icon: UserCircle,
      active:
        pathname.startsWith("/me/settings") ||
        pathname.startsWith("/me/books") ||
        pathname.startsWith("/me/characters") ||
        pathname.startsWith("/me/inspiration"),
    },
  ];

  // Hide the desktop corner dock on pages that already render a topbar or inline language control.
  const hasOwnLanguageControl =
    pathname === "/" ||
    pathname === "/en" ||
    pathname === "/library" ||
    pathname.startsWith("/library/") ||
    pathname === "/en/library" ||
    pathname.startsWith("/en/library/") ||
    pathname.startsWith("/me/books") ||
    pathname.startsWith("/me/settings");
  const showDesktopDock = !hasOwnLanguageControl;

  const openBookAgent = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(BOOK_AGENT_OPEN_EVENT));
    }
  };

  return (
    <>
      <nav
        className="family-platform-nav"
        lang={isEn ? "en" : "zh-CN"}
        aria-label={isEn ? "Family story navigation" : "家庭故事平台主导航"}
      >
        {leftItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              preload={!item.active}
              aria-current={item.active ? "page" : undefined}
            >
              <Icon aria-hidden="true" weight={item.active ? "fill" : "regular"} />
              <span>{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          className="family-platform-nav-bot"
          onClick={openBookAgent}
          aria-haspopup="dialog"
          aria-label={isEn ? "Open Book Finder" : "打开绘本选书助手"}
          title={isEn ? "Book Finder" : "绘本选书助手"}
        >
          <span className="family-platform-nav-bot-orb" aria-hidden="true">
            <AiBotIcon size={32} />
          </span>
        </button>

        {rightItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              preload={!item.active}
              aria-current={item.active ? "page" : undefined}
            >
              <Icon aria-hidden="true" weight={item.active ? "fill" : "regular"} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
      {showDesktopDock ? <LocaleToggle variant="desktopDock" /> : null}
      <LibraryBookAgent
        floatingTrigger={isLibraryIndex}
        locale={onEnglishRoute ? "en" : undefined}
      />
    </>
  );
}

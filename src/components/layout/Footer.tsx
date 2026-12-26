"use client";

import { LocaleSwitchLink } from "@/components/i18n/LocalizedText";
import Link from "@/components/layout/NavigationLink";
import { useLocale } from "@/components/i18n/LocaleProvider";

type FooterLink = {
  zh: string;
  en: string;
  href: string;
  enHref?: string;
};

type FooterGroup = {
  zh: string;
  en: string;
  links: FooterLink[];
};

const GROUPS: FooterGroup[] = [
  {
    zh: "探索与创作",
    en: "Explore",
    links: [
      { zh: "创作绘本", en: "Create a book", href: "/#story-creation", enHref: "/en#story-creation" },
      { zh: "双语绘本馆", en: "Library", href: "/library", enHref: "/en/library" },
      { zh: "精选专题", en: "Story topics", href: "/library/topics", enHref: "/en/library/topics" },
      { zh: "每日灵感", en: "Daily ideas", href: "/inspiration", enHref: "/en/inspiration" },
    ],
  },
  {
    zh: "更多方式",
    en: "More",
    links: [
      { zh: "绘本定制", en: "Custom studio", href: "/custom" },
      { zh: "礼物绘本", en: "Gift books", href: "/gifts" },
      { zh: "添加到主屏幕", en: "Add to Home Screen", href: "/install" },
    ],
  },
  {
    zh: "关于我们",
    en: "About",
    links: [
      { zh: "关于 StoryBloom", en: "About StoryBloom", href: "/about", enHref: "/en/about" },
      { zh: "联系我们", en: "Contact us", href: "/about#contact", enHref: "/en/about#contact" },
      { zh: "儿童与家庭数据", en: "Children & family data", href: "/child-family-data" },
    ],
  },
];

const LEGAL_LINKS: FooterLink[] = [
  { zh: "隐私与数据", en: "Privacy & data", href: "/privacy" },
  { zh: "分析设置", en: "Analytics settings", href: "/privacy#analytics-controls" },
];

export default function Footer() {
  const { isEn: english } = useLocale();

  return (
    <footer className="site-footer" lang={english ? "en" : undefined}>
      <div className="footer-shell">
        <div className="footer-main">
          <div className="footer-brand">
            <Link href={english ? "/en" : "/"} className="footer-wordmark">
              StoryBloom
            </Link>
            <p className="footer-tagline">
              {english
                ? "Bilingual picture books for everyday family reading."
                : "把身边的小事，写成陪孩子共读的双语绘本。"}
            </p>
          </div>

          <nav
            className="footer-columns"
            aria-label={english ? "Footer navigation" : "页脚导航"}
          >
            {GROUPS.map((group) => (
              <div key={group.zh} className="footer-column">
                <h2 className="footer-heading">
                  {english ? group.en : group.zh}
                </h2>
                <ul>
                  {group.links.filter(link => {
                    if (process.env.NEXT_PUBLIC_READING_ONLY === "1" && link.href === "/#story-creation") return false;
                    const limited = process.env.NEXT_PUBLIC_READING_ONLY === "1" || process.env.NEXT_PUBLIC_STUDIO_WORKER === "1";
                    return !limited || !["/inspiration", "/custom"].includes(link.href);
                  }).map((link) => (
                    <li key={link.href}>
                      <Link
                        href={english ? link.enHref ?? link.href : link.href}
                        hrefLang={english ? "en" : "zh-CN"}
                        className="footer-link"
                      >
                        {english ? link.en : link.zh}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="footer-bottom">
          <span className="footer-text">
            &copy; {new Date().getFullYear()} StoryBloom
          </span>
          <div className="footer-legal">
            <LocaleSwitchLink
              targetLocale={english ? "zh" : "en"}
              href={english ? "/library" : "/en/library"}
              hrefLang={english ? "zh-CN" : "en"}
              className="footer-link"
            >
              {english ? "中文绘本馆" : "English"}
            </LocaleSwitchLink>
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.href}
                href={english ? link.enHref ?? link.href : link.href}
                hrefLang={english ? "en" : "zh-CN"}
                className="footer-link"
              >
                {english ? link.en : link.zh}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}

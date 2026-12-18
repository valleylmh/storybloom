"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CalendarHeart,
  CaretRight,
  CloudArrowUp,
  MagnifyingGlass,
  Plus,
} from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import {
  groupGrowthRecordsByChild,
  type GrowthRecord,
} from "@/lib/growth-records";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import { useAuth } from "@/hooks/useAuth";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import styles from "./GrowthJournal.module.css";

export default function GrowthJournal({
  records,
  loading,
  local = false,
  error = false,
}: {
  records: GrowthRecord[];
  loading: boolean;
  local?: boolean;
  error?: boolean;
}) {
  const { isEn, t } = useLocale();
  const { session, supabase, openLoginModal } = useAuth();
  const account = useAccountSync();
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");

  async function openBook(record: GrowthRecord) {
    if (opening) return;
    setOpening(record.id);
    setOpenError("");
    try {
      if (!local && session && supabase) {
        const story =
          account.stories.find(
            (item) => item.clientStoryId === record.storyId,
          )?.result || record.story;
        await localStoryRepository.save({ result: story });
        window.location.href = `/?mode=minimal&book=${encodeURIComponent(story.storyId)}`;
      } else {
        const existing = await localStoryRepository.get(record.storyId);
        if (!existing) await localStoryRepository.save({ result: record.story });
        window.location.href = `/?mode=minimal&book=${encodeURIComponent(existing?.clientStoryId || record.story.storyId)}`;
      }
    } catch {
      setOpenError(
        t(
          "绘本暂时没能打开，请检查网络后重试。成长记录仍然保留。",
          "Couldn't open this book right now. Please check your connection and try again.",
        ),
      );
    } finally {
      setOpening("");
    }
  }

  const children = groupGrowthRecordsByChild(records);
  const active = children.some((child) => child.childKey === selected)
    ? selected
    : "";
  const visible = records
    .filter(
      (record) =>
        (!active || record.childKey === active) &&
        `${record.idea} ${record.note} ${record.story.coverTitle}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
    )
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
  const months = [...new Set(visible.map((record) => record.occurredOn.slice(0, 7)))];

  const handleLoginClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !openLoginModal ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    openLoginModal({ next: "/me", locale: isEn ? "en" : "zh" });
  };

  return (
    <div className={styles.journal}>
      {/* Desktop editorial hero */}
      <header className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>
            {t("一点一滴，都是长大的模样", "EVERY LITTLE MOMENT MATTERS")}
          </p>
          <h2>
            {isEn ? (
              <>
                Keep today&apos;s small moments
                <br />
                for the grown-up they&apos;ll become.
              </>
            ) : (
              <>
                把小小的今天，
                <br />
                留给长大的你。
              </>
            )}
          </h2>
          <p className={styles.intro}>
            {t(
              "真实的小事、珍贵的照片，还有只属于你们的故事。",
              "Real everyday stories, cherished photos, and keepsakes made just for your family.",
            )}
          </p>
          <Link className={styles.create} href="/?mode=minimal#story-creation">
            {t("＋ 记录成长时刻", "+ Record a moment")}
          </Link>
        </div>
        <div className={styles.keepsake} aria-hidden="true">
          <span>{t("我们的成长手记", "OUR JOURNAL")}</span>
          <strong>{records.length.toString().padStart(2, "0")}</strong>
          <small>{t("个值得记住的时刻", "moments saved")}</small>
          <i>{t("慢慢长大 · 好好收藏", "Grow slowly · Keep warmly")}</i>
        </div>
      </header>

      {/* Mobile native App top summary row */}
      <div className={styles.mobileHeader}>
        <div className={styles.mobileTitleGroup}>
          <h2>{t("成长手记", "Growth Moments")}</h2>
          <span className={styles.mobileBadge}>
            {isEn
              ? `${records.length} ${records.length === 1 ? "moment" : "moments"}`
              : `${records.length} 个时刻`}
          </span>
        </div>
        <Link
          className={styles.mobileCreateBtn}
          href="/?mode=minimal#story-creation"
        >
          <Plus size={15} weight="bold" aria-hidden="true" />
          <span>{t("记一笔", "Record")}</span>
        </Link>
      </div>

      {local ? (
        <Link
          href="/login?next=%2Fme"
          className={styles.localBanner}
          onClick={handleLoginClick}
        >
          <span className={styles.localBannerIcon} aria-hidden="true">
            <CloudArrowUp size={18} weight="duotone" />
          </span>
          <span className={styles.localBannerCopy}>
            <strong>{t("当前保存在本机浏览器", "Saved on this device")}</strong>
            <span>
              {t(
                "登录后自动跨设备同步家庭成长记录",
                "Sign in to sync family moments across devices",
              )}
            </span>
          </span>
          <CaretRight
            size={15}
            weight="bold"
            className={styles.localBannerArrow}
            aria-hidden="true"
          />
        </Link>
      ) : null}

      {records.length > 0 ? (
        <div className={styles.toolbar}>
          <div className={styles.filters} aria-label={t("按孩子筛选", "Filter by child")}>
            <button
              type="button"
              aria-pressed={!active}
              onClick={() => setSelected("")}
            >
              {t("全部时刻", "All")} <span>{records.length}</span>
            </button>
            {children.length > 1
              ? children.map((child) => (
                  <button
                    type="button"
                    key={child.childKey}
                    aria-pressed={active === child.childKey}
                    onClick={() => setSelected(child.childKey)}
                  >
                    {child.childName}
                  </button>
                ))
              : null}
          </div>
          <label className={styles.searchField}>
            <MagnifyingGlass size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={t("搜索成长记录", "Search growth moments")}
              placeholder={t("找找记忆里的小事…", "Search memories…")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      ) : null}

      {openError ? (
        <p className={styles.alert} role="alert">
          {openError}
        </p>
      ) : null}

      {loading && !records.length ? (
        <p className={styles.empty} role="status">
          {t("正在翻开成长手记…", "Opening your growth journal…")}
        </p>
      ) : error ? (
        <p className={styles.empty} role="alert">
          {t(
            "暂时没能读取成长记录，请稍后重试。",
            "Couldn't load growth moments. Please try again.",
          )}
        </p>
      ) : !records.length ? (
        <section className={styles.empty}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <CalendarHeart size={26} weight="duotone" />
          </span>
          <h3>
            {t(
              "第一篇成长手记，从今天开始",
              "Start your first growth moment today",
            )}
          </h3>
          <p>
            {t(
              "第一次骑车、睡前的一句话、一次勇敢的尝试——平凡的小事也值得留下。",
              "A first bike ride, a bedtime quote, or a brave little try—everyday moments are worth keeping.",
            )}
          </p>
          <Link
            href="/?mode=minimal#story-creation"
            className={styles.emptyCta}
          >
            {t("记录第一件小事", "Record first moment")}
          </Link>
        </section>
      ) : !visible.length ? (
        <p className={styles.empty}>
          {t(
            "没有找到相关记录，试试其他关键词。",
            "No matching moments found. Try another keyword.",
          )}
        </p>
      ) : (
        <section
          aria-label={t("成长时间轴", "Growth timeline")}
          className={styles.timeline}
        >
          {months.map((month) => (
            <section className={styles.month} key={month}>
              <h3>
                <strong>
                  {isEn
                    ? new Date(`${month}-01T00:00:00`).toLocaleString("en-US", {
                        month: "short",
                      })
                    : `${Number(month.slice(5))}月`}
                </strong>
                <span>{month.slice(0, 4)}</span>
              </h3>
              <div className={styles.entries}>
                {visible
                  .filter((record) => record.occurredOn.startsWith(month))
                  .map((record) => {
                    const cover = record.story.pages.find(
                      (page) => page.imageUrl && page.imageStatus === "complete",
                    )?.imageUrl;
                    return (
                      <article key={record.id} className={styles.entry}>
                        <time dateTime={record.occurredOn}>
                          {Number(record.occurredOn.slice(8))}
                          {isEn ? "" : <small>日</small>}
                        </time>
                        <button
                          type="button"
                          disabled={Boolean(opening)}
                          onClick={() => void openBook(record)}
                          className={styles.entryLink}
                        >
                          <div className={styles.cover}>
                            {cover ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={cover}
                                alt={
                                  isEn
                                    ? `Cover of ${record.story.coverTitle}`
                                    : `${record.story.coverTitle}绘本封面`
                                }
                                loading="lazy"
                              />
                            ) : (
                              <span>
                                {isEn ? (
                                  <>
                                    Story
                                    <br />
                                    Note
                                  </>
                                ) : (
                                  <>
                                    成长
                                    <br />
                                    手记
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                          <div className={styles.copy}>
                            <h4>{record.idea || record.story.coverTitle}</h4>
                            {record.note ? <p>{record.note}</p> : null}
                            <span className={styles.read}>
                              {opening === record.id
                                ? t("正在打开绘本…", "Opening book…")
                                : t("翻开这段成长故事 →", "Open this story →")}
                            </span>
                          </div>
                        </button>
                      </article>
                    );
                  })}
              </div>
            </section>
          ))}
        </section>
      )}
    </div>
  );
}

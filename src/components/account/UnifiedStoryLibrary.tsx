"use client";

import { useEffect, useState } from "react";
import {
  ClockCounterClockwise,
  DotsThree,
  Headphones,
  MagnifyingGlass,
  Plus,
} from "@phosphor-icons/react";
import Link from "@/components/layout/NavigationLink";
import { useLocale } from "@/components/i18n/LocaleProvider";
import LocaleToggle from "@/components/i18n/LocaleToggle";
import { useAuth } from "@/hooks/useAuth";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import AccountSyncStatus from "@/components/sync/AccountSyncStatus";
import { createCloudStoryRepository } from "@/lib/repositories/cloud-story-repository";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import { openAccountStory } from "@/lib/sync/open-account-story";
import { revokeSharesBeforeStoryDeletion } from "@/lib/client-share-management";
import {
  getSavedStoryKey,
  isPlayableSavedStory,
  myBookHref,
} from "@/lib/library/my-books";
import type { SavedStory } from "@/lib/repositories/story-repository";
import styles from "./StoryCollection.module.css";

export default function UnifiedStoryLibrary() {
  const { isEn, t } = useLocale();
  const { supabase, session, loading: authLoading } = useAuth();
  const sync = useAccountSync();
  const [local, setLocal] = useState<SavedStory[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<SavedStory | null>(null);
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (session || authLoading) return;
    let active = true;
    const load = () => {
      void localStoryRepository
        .list()
        .then((rows) => {
          if (active) setLocal(rows);
        })
        .catch(() => {
          if (active) {
            setError(
              t(
                "本机作品暂时未能读取，请稍后重试。",
                "Couldn't load books saved on this device. Please try again.",
              ),
            );
          }
        })
        .finally(() => {
          if (active) setLocalLoading(false);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [session, authLoading, t]);

  const records = session ? sync.stories : local;
  const loading = authLoading || (session ? sync.loading : localLoading);
  const visible = records
    .filter(
      (story) =>
        (filter === "all" ||
          (filter === "complete"
            ? story.status === "complete"
            : story.status !== "complete")) &&
        story.result.coverTitle
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  async function act(story: SavedStory, action: "open" | "rename" | "delete") {
    if (busy) return;
    if (action === "rename" && !title.trim()) return;
    const deleteConfirmMessage = isEn
      ? `Delete "${story.result.coverTitle}"? ${
          session
            ? "It will also be removed from your synced devices, and any "
            : "Any "
        }shared links will be revoked.`
      : `删除《${story.result.coverTitle}》？${session ? "其他设备同步后也会移除，" : ""}相关分享将撤销。`;
    if (action === "delete" && !window.confirm(deleteConfirmMessage)) return;
    setBusy(story.clientStoryId);
    setError("");
    try {
      if (action === "open") {
        if (session && story.id !== story.clientStoryId) {
          await openAccountStory(story.result, session.user.id, story.id);
        } else {
          window.location.href = `/?mode=minimal&book=${encodeURIComponent(story.result.storyId)}`;
        }
        return;
      }
      const operation = async () => {
        const repository =
          supabase && session
            ? createCloudStoryRepository(supabase, session.user.id)
            : null;
        const remote = repository
          ? (await repository.list()).find(
              (row) => row.clientStoryId === story.clientStoryId,
            )
          : undefined;
        if (action === "rename") {
          if (remote && repository) {
            await repository.update(remote.id, { title: title.trim() });
          } else {
            await localStoryRepository.update(story.clientStoryId, {
              title: title.trim(),
            });
          }
          return;
        }
        await revokeSharesBeforeStoryDeletion({
          storyId: story.clientStoryId,
          accessToken: session?.access_token,
        });
        if (remote && repository) await repository.remove(remote.id);
        await localStoryRepository.remove(story.clientStoryId);
      };
      if (session) await sync.mutate(operation);
      else {
        await operation();
        setLocal(await localStoryRepository.list());
      }
      setEditing(null);
    } catch {
      setError(
        t(
          "操作尚未完成，请检查网络后重试。已有作品仍可在列表中查看。",
          "Couldn't finish that action. Please check your connection and try again. Your existing books are still safe.",
        ),
      );
    } finally {
      setBusy("");
    }
  }

  const filterOptions: Array<[string, string]> = [
    ["all", t("全部", "All")],
    ["complete", t("已完成", "Complete")],
    ["pending", t("待完成", "Drafts")],
  ];

  return (
    <main className={styles.collection}>
      {/* Desktop editorial hero */}
      <header className={styles.hero}>
        <div>
          <p>{t("每一本，都是你们的故事", "EVERY BOOK IS YOUR FAMILY'S STORY")}</p>
          <h2>
            {t(
              "把想象，收藏成一本本绘本。",
              "Turn everyday imagination into keepsake picture books.",
            )}
          </h2>
          <span>
            {isEn
              ? `${records.length} custom ${records.length === 1 ? "book" : "books"} · Open anytime to read or keep creating`
              : `${records.length} 本专属作品 · 随时翻开，继续创造`}
          </span>
        </div>
        <Link href="/?mode=minimal#story-creation">
          {t("＋ 创作新绘本", "+ Create a book")}
        </Link>
      </header>

      {/* Mobile compact summary + action strip */}
      <div className={styles.mobileBar}>
        <span className={styles.mobileCount}>
          {isEn
            ? `${records.length} ${records.length === 1 ? "book" : "books"}`
            : `${records.length} 本专属绘本`}
        </span>
        <div className={styles.mobileBarActions}>
          <Link href="/library/reading" className={styles.mobileHistoryBtn}>
            <ClockCounterClockwise size={15} weight="bold" aria-hidden="true" />
            <span>{t("阅读记录", "History")}</span>
          </Link>
          <Link
            href="/?mode=minimal#story-creation"
            className={styles.mobileCreateBtn}
          >
            <Plus size={15} weight="bold" aria-hidden="true" />
            <span>{t("新建", "New")}</span>
          </Link>
        </div>
      </div>

      {session && <AccountSyncStatus />}

      <div className={styles.toolbar}>
        <div className={styles.filters} aria-label={t("作品状态", "Book status")}>
          {filterOptions.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={styles.searchGroup}>
          <label className={styles.searchField}>
            <MagnifyingGlass size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={t("搜索我的绘本", "Search my books")}
              placeholder={t("搜索作品名称…", "Search book titles…")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className={styles.desktopLocale}>
            <LocaleToggle variant="compact" />
          </div>
        </div>
      </div>

      {error ? (
        <p className={styles.alert} role="alert">
          {error}
        </p>
      ) : null}

      {editing ? (
        <form
          className={styles.edit}
          onSubmit={(event) => {
            event.preventDefault();
            void act(editing, "rename");
          }}
        >
          <label>
            {t("绘本名称", "Book title")}
            <input
              autoFocus
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <div className={styles.editActions}>
            <button disabled={!!busy || !title.trim()} type="submit">
              {t("保存名称", "Save title")}
            </button>
            <button
              disabled={!!busy}
              type="button"
              onClick={() => setEditing(null)}
            >
              {t("取消", "Cancel")}
            </button>
          </div>
        </form>
      ) : null}

      {!records.length ? (
        <section className={styles.empty}>
          <span>✦</span>
          <h3>
            {loading
              ? t("正在整理你的书架…", "Organizing your bookshelf…")
              : t(
                  "第一本绘本，从一个小小的想法开始",
                  "Your first picture book starts with one small moment",
                )}
          </h3>
          {!loading ? (
            <>
              <p>
                {t(
                  "写下今天的小事，让孩子成为故事的主角。",
                  "Jot down something from today and make your child the hero of the story.",
                )}
              </p>
              <Link
                href="/?mode=minimal#story-creation"
                className={styles.emptyCta}
              >
                {t("开始创作 →", "Start creating →")}
              </Link>
            </>
          ) : null}
        </section>
      ) : !visible.length ? (
        <p className={styles.empty}>
          {t(
            "没有找到符合条件的作品，试试其他名称或状态。",
            "No matching books found. Try another title or filter.",
          )}
        </p>
      ) : null}

      <section
        className={styles.grid}
        aria-label={
          session ? t("账号绘本", "Account books") : t("本机绘本", "Local books")
        }
      >
        {visible.map((story) => {
          const cover = story.result.pages.find(
            (page) =>
              page.imageUrl && !page.imageUrl.startsWith("data:image/svg+xml"),
          )?.imageUrl;
          const playable = isPlayableSavedStory(story);
          return (
            <article className={styles.book} key={story.clientStoryId}>
              <button
                type="button"
                className={styles.open}
                disabled={!!busy}
                onClick={() => void act(story, "open")}
                aria-label={
                  isEn
                    ? `Open "${story.result.coverTitle}"`
                    : `阅读《${story.result.coverTitle}》`
                }
              >
                <span className={styles.cover}>
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" loading="lazy" />
                  ) : (
                    <span>{story.result.coverTitle}</span>
                  )}
                  {story.status !== "complete" ? (
                    <small>{t("待完成", "Draft")}</small>
                  ) : null}
                </span>
                <h3>{story.result.coverTitle}</h3>
              </button>
              <div className={styles.bookFooter}>
                <div className={styles.bookActions}>
                  {playable ? (
                    <Link
                      className={styles.listen}
                      href={myBookHref(getSavedStoryKey(story))}
                    >
                      <Headphones size={13} weight="bold" aria-hidden="true" />
                      <span>{t("去听书", "Listen")}</span>
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    className={styles.read}
                    disabled={!!busy}
                    onClick={() => void act(story, "open")}
                  >
                    {busy === story.clientStoryId
                      ? t("处理中…", "Working…")
                      : story.status === "complete"
                        ? t("编辑", "Edit")
                        : t("继续创作", "Continue")}
                  </button>
                </div>
                <details className={styles.more}>
                  <summary
                    aria-label={
                      isEn
                        ? `Manage "${story.result.coverTitle}"`
                        : `管理《${story.result.coverTitle}》`
                    }
                  >
                    <DotsThree size={20} weight="bold" aria-hidden="true" />
                  </summary>
                  <div>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => {
                        setEditing(story);
                        setTitle(story.result.coverTitle);
                      }}
                    >
                      {t("改标题", "Rename")}
                    </button>
                    <button
                      type="button"
                      className={styles.delete}
                      disabled={!!busy}
                      onClick={() => void act(story, "delete")}
                    >
                      {t("删除", "Delete")}
                    </button>
                  </div>
                </details>
              </div>
            </article>
          );
        })}
      </section>

      {!session && (
        <details className={styles.sync}>
          <summary>
            {t("本机保存与跨设备同步", "Local storage & cross-device sync")}
          </summary>
          <div className={styles.syncBody}>
            <AccountSyncStatus />
          </div>
        </details>
      )}
      <p className={styles.readingLink}>
        {t("想继续读绘本馆的故事？", "Want to continue reading from the Library? ")}{" "}
        <Link href="/library/reading">
          {t("查看阅读记录与收藏 →", "View reading history & favorites →")}
        </Link>
      </p>
    </main>
  );
}

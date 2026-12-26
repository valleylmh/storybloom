import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HOME_STORY_STARTERS, HOME_STORY_STARTER_GROUPS } from "../src/lib/home-story-starters";

function source(path: string) {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
}

describe("family story platform navigation", () => {
  it("keeps mobile destinations explicit in both languages", () => {
    const nav = source("../src/components/layout/FamilyPlatformNav.tsx");
    expect(nav).toContain('label: isEn ? "Library" : "绘本馆"');
    expect(nav).toContain('label: isEn ? "Create" : "创作"');
    expect(nav).toContain('label: isEn ? "Moments" : "成长"');
    expect(nav).toContain('label: isEn ? "Me" : "我的"');
    expect(nav).toContain('isEn ? "/en#story-creation" : "/#story-creation"');
    expect(nav).toContain("isReaderDetail(pathname)");
  });

  it("gives the home page equal reading and creation entry points", () => {
    const home = source("../src/components/home/HomeExperience.tsx");
    const creation = source("../src/components/book/MinimalStoryEntry.tsx");
    const starters = source("../src/components/home/HomeStoryStarters.tsx");
    expect(home).toContain("今晚读一本");
    expect(creation).toContain("把成长写成 AI 绘本");
    expect(creation).toContain("让孩子听见自己的故事");
    expect(creation).toContain("下一步确认角色和画风");
    expect(creation).toContain("Review the cast and art style");
    expect(creation).toContain("经授权克隆的家人声音");
    expect(starters).not.toContain("home-starter-pager");
    expect(starters).not.toContain("home-starter-dot");
    expect(starters).not.toContain("home-starter-rotation");
    expect(home).not.toContain("home-header-mode-toggle");
    expect(creation).toContain("生成绘本并保存为成长记录");
    expect(source("../src/components/book/StoryCastDialog.tsx")).toContain('role="switch"');
    expect(creation).not.toContain("minimal-home-growth-option");
    expect(home).toContain('localizedPath("/library", locale)');
    expect(home).toContain("href={PROJECT_REPOSITORY}");
    expect(home).toContain('id="story-creation"');
    expect(home).not.toContain('href="/me/books"');
    expect(home).not.toContain("home-library-listen");
    expect(home).not.toContain("home-privacy-note");
  });

  it("keeps the homepage light sweep clipped to the title text", () => {
    const css = source("../src/app/globals.css");
    expect(css).toMatch(/\.minimal-entry\.minimal-entry-home h1\s*\{[^}]*background-clip:\s*text;[^}]*animation:\s*home-title-light-sweep\b/);
    expect(css).toContain("@keyframes home-title-light-sweep");
  });

  it("provides distinct bilingual scene starters that fit the editable idea field", () => {
    expect(HOME_STORY_STARTER_GROUPS.map(group => group.length)).toEqual([5, 5, 5]);
    expect(HOME_STORY_STARTER_GROUPS.flat()).toEqual(HOME_STORY_STARTERS);
    expect(new Set(HOME_STORY_STARTERS.map(starter => starter.id)).size).toBe(15);
    for (const locale of ["zh", "en"] as const) {
      const starters = HOME_STORY_STARTERS.map(starter => starter[locale]);
      expect(new Set(starters.map(starter => starter.label)).size).toBe(starters.length);
      expect(new Set(starters.map(starter => starter.hint)).size).toBe(starters.length);
      for (const { hint, idea } of starters) {
        expect(hint.length).toBeGreaterThan(0);
        expect(idea.length).toBeGreaterThan(hint.length);
        expect(idea.length).toBeLessThanOrEqual(100);
      }
    }
  });

  it("keeps local and private-cloud guidance in My instead of the homepage", () => {
    const settings = source("../src/components/account/AccountSettingsPanel.tsx");
    expect(settings).toContain("登录后绘本和成长记录自动同步到账号");
    expect(settings).toContain("本地清理用于移除设备缓存");
    expect(settings).toContain("首次上传现场照片需要监护人授权");
  });

  it("shows an illustration or a book-cover placeholder for every recent work", () => {
    const library = source("../src/components/account/LocalStoryLibrary.tsx");
    expect(library).toContain(
      'page.imageStatus === "complete" && isUsableStoryCover(page.imageUrl)',
    );
    expect(library).toContain('!normalized.startsWith("data:image/svg+xml")');
    expect(library).toContain('className="history-cover"');
    expect(library).toContain("<img src={coverImage}");
    expect(library).toContain("<BookOpenText");
  });

  it("uses an in-app mobile-safe confirmation before deleting a recent work", () => {
    const library = source("../src/components/account/LocalStoryLibrary.tsx");
    const styles = source("../src/components/account/Account.module.css");
    expect(library).not.toContain("window.confirm");
    expect(library).toContain('role="alertdialog"');
    expect(library).toContain('aria-modal="true"');
    expect(library).toContain("localStoryRepository.remove(storyId)");
    expect(library).toContain("local-story-delete-not-persisted");
    expect(library).toContain("setDeleteError(copy.deleteError)");
    expect(styles).toContain(".deleteDialogBackdrop");
    expect(styles).toContain("touch-action: manipulation");
    expect(styles).toContain("env(safe-area-inset-bottom)");
  });

  it("requires an explicit action before account reading sync", () => {
    const sync = source(
      "../src/components/library/ReadingSyncControl.tsx",
    );
    expect(sync).toContain("不会因为登录自动上传");
    expect(sync).toContain("合并并开启同步");
    expect(sync).toContain("setReadingSyncEnabled(true)");
  });

  it("connects a library book to character selection and Anchor confirmation", () => {
    const detail = source(
      "../src/app/library/[seriesId]/[bookId]/page.tsx",
    );
    const creation = source(
      "../src/components/book/MinimalStoryEntry.tsx",
    );
    const preview = source("../src/components/book/BookPreview.tsx");
    const cast = source("../src/components/book/StoryCastDialog.tsx");
    expect(detail).toContain("storyCreationHref({ personalize:");
    expect(detail).toContain("让孩子成为故事主角");
    expect(cast).toContain("确认孩子在这个故事里的形象");
    expect(cast).toContain("确认并生成专属版");
    expect(creation).toContain("sourceLibraryBookId");
    expect(preview).toContain("查看原始馆藏故事");
  });
});

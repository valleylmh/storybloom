import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const bookPageSource = readFileSync(
  fileURLToPath(
    new URL(
      "../src/app/library/[seriesId]/[bookId]/page.tsx",
      import.meta.url,
    ),
  ),
  "utf8",
);
const bookToolsSource = readFileSync(
  fileURLToPath(
    new URL(
      "../src/components/library/LibraryBookTools.tsx",
      import.meta.url,
    ),
  ),
  "utf8",
);
const storyVideoSource = readFileSync(
  fileURLToPath(
    new URL(
      "../src/components/video/StoryVideoPanel.tsx",
      import.meta.url,
    ),
  ),
  "utf8",
);
const globalStyles = readFileSync(
  fileURLToPath(new URL("../src/app/globals.css", import.meta.url)),
  "utf8",
);

describe("library book detail layout", () => {
  it("keeps the favorite action at the title's upper-right edge", () => {
    expect(bookPageSource).toContain('className="library-book-title-row"');
    expect(bookPageSource).toContain("<LibraryFavoriteButton");
    expect(bookPageSource).toContain("compact");
    expect(globalStyles).toContain(".library-book-title-row");
    expect(globalStyles).toContain("grid-template-columns: minmax(0, 1fr) auto");
    expect(globalStyles).toContain(".library-favorite-button-compact");
  });

  it("labels the share tiles and announces the copied state in both languages", () => {
    expect(bookToolsSource).toContain('role="group" aria-label={t("视频与分享操作", "Video and share actions")}');
    expect(bookToolsSource).toContain('title={t("复制公开阅读链接", "Copy reading link")}');
    expect(bookToolsSource).toContain('shareStatus === "copied"');
    expect(bookToolsSource).toContain('t("已复制", "Copied")');
    expect(globalStyles).toMatch(/\.library-book-tool-tile \{[^}]*min-width: 72px/);
  });

  it("supplies the published series playlist before tools without a recommendation rail", () => {
    const playlist = bookPageSource.indexOf("playlist={seriesBooks.filter((item) => !item.comingSoon)");
    expect(playlist).toBeGreaterThan(-1);
    expect(bookPageSource.indexOf("<LibraryBookTools")).toBeGreaterThan(playlist);
    expect(bookPageSource).not.toContain("<LibraryRelatedBooks");
    expect(bookPageSource).not.toContain("getLibraryRecommendations");
  });

  it("opens the flipbook video dialog with the edition and library audio", () => {
    expect(bookToolsSource).toContain("setVideoDialogOpen(true)");
    expect(bookToolsSource).toContain("videoDialogOpen && STORY_VIDEO_ENABLED");
    expect(bookToolsSource).toContain("<StoryVideoPanel");
    expect(bookToolsSource).toContain('format="flipbook"');
    expect(bookToolsSource).toContain("libraryAudio={libraryAudio}");
    expect(bookToolsSource).toContain("edition={edition}");
    expect(bookToolsSource).toContain("disabled={!allImagesReady}");
  });

  it("uses a styled accessible narration-language popover", () => {
    expect(storyVideoSource).toContain("story-video-language-trigger");
    expect(storyVideoSource).toContain('aria-haspopup="listbox"');
    expect(storyVideoSource).toContain('role="option"');
    expect(storyVideoSource).toContain('shortLabel: "中"');
    expect(storyVideoSource).toContain("selectedNarrationShortLabel");
    expect(storyVideoSource).not.toContain("CaretDown");
    expect(storyVideoSource).not.toContain('className="story-video-select"');
    expect(globalStyles).toContain(".story-video-language-popover");
    expect(globalStyles).toContain(".story-video-language-option-selected");
  });
});

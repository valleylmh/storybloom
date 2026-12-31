import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  new URL("../src/components/home/HomeExperience.tsx", import.meta.url),
  "utf8",
);
const bookPreviewSource = readFileSync(
  new URL("../src/components/book/BookPreview.tsx", import.meta.url),
  "utf8",
);
const globalStyles = readFileSync(
  new URL("../src/app/globals.css", import.meta.url),
  "utf8",
);

describe("reliable generation homepage contract", () => {
  it("does not infer generation progress from percentages or elapsed time", () => {
    expect(pageSource).not.toContain("setProgress(");
    expect(pageSource).not.toContain("elapsedSeconds");
    expect(pageSource).not.toContain("getGenerationStepIndex");
    expect(pageSource).not.toContain("progressInterval");
    expect(pageSource).not.toContain("Math.round(progress)");
  });

  it("uses persistent text tasks without showing outline review as a generation gate", () => {
    expect(pageSource).toContain('generationRequestMode: "async"');
    expect(pageSource).toContain("writeActiveGenerationTask({");
    expect(pageSource).toContain("requestStoryGenerationTask({");
    expect(pageSource).toContain("const shouldReviewOutline = false;");
    expect(pageSource).not.toContain("<StoryOutlineReview");
    // Older in-flight tasks are confirmed automatically, then continue to
    // illustration generation without showing an eight-page form.
    expect(pageSource).toContain("confirmStoryOutline({");
    expect(pageSource).toContain('task.status === "reviewing_outline"');
    expect(pageSource).toContain("shouldMountBookPreview(step, Boolean(result))");
  });

  it("mounts the creator for both home and personalized entries", () => {
    expect(pageSource.match(/<MinimalStoryEntry\b/g)).toHaveLength(2);
    expect(pageSource).toContain("initialRetryDraft={retryDraft}");
    expect(pageSource).toContain("sourceBookId={growthVersionPreset ? undefined : personalizationEntry || undefined}");
    expect(pageSource.match(/onSubmit=\{handleGenerate\}/g)).toHaveLength(2);
  });

  it("keeps the home creator header flush with the viewport top", () => {
    expect(pageSource).toContain("minimal-page-shell");
    expect(pageSource).toContain('<header className="home-topbar">');
    expect(globalStyles).toMatch(/\.minimal-page-shell \{[^}]*padding: 0 24px 72px/);
    expect(globalStyles).toMatch(/\.home-topbar \{[^}]*width: 100vw/);
  });

  it("keeps recent-story actions on one row at tablet widths", () => {
    expect(globalStyles).toContain(
      "grid-template-columns: 58px minmax(0, 1fr) auto",
    );
    expect(globalStyles).toContain("flex-wrap: nowrap");
    expect(globalStyles).toContain("white-space: nowrap");
  });

  it("resumes pending illustrations by polling and publishes the recovered page", () => {
    expect(bookPreviewSource).toContain("await pollIllustrationPage(input)");
    expect(bookPreviewSource).toContain("replacePageInState(outcome.page)");
    expect(bookPreviewSource).not.toContain("markStaleIllustrationsFailed");
  });
});

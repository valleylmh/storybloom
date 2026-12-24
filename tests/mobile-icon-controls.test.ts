import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const globalStyles = readFileSync(
  fileURLToPath(new URL("../src/app/globals.css", import.meta.url)),
  "utf8",
);
const castSource = readFileSync(
  fileURLToPath(
    new URL("../src/components/book/StoryCastDialog.tsx", import.meta.url),
  ),
  "utf8",
);

const castStyles = readFileSync(new URL("../src/components/book/StoryCastDialog.module.css", import.meta.url), "utf8");

function readCssBlock(selector: string, css = globalStyles) {
  const marker = `\n${selector} {`;
  const markerStart = css.lastIndexOf(marker);
  const start = markerStart < 0 ? -1 : markerStart + 1;
  if (start < 0) throw new Error(`Missing CSS selector: ${selector}`);
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}

describe("mobile icon-only controls", () => {
  it("uses an SVG and a square iOS-reset close button in the protagonist dialog", () => {
    expect(castSource).toContain(
      '<X size={18} />',
    );

    const closeButton = readCssBlock(".closeBtn", castStyles);
    expect(closeButton).toContain("width: 36px;");
    expect(closeButton).toContain("height: 36px;");
    expect(closeButton).toContain("padding: 0;");
    expect(closeButton).toContain("-webkit-appearance: none;");
    expect(closeButton).toContain("place-items: center;");
  });

  it("keeps previous and next page icons inside fixed square controls", () => {
    const pageButton = readCssBlock(".book-nav-btn");
    expect(pageButton).toContain("width: 44px;");
    expect(pageButton).toContain("height: 44px;");
    expect(pageButton).toContain("padding: 0;");
    expect(pageButton).toContain("-webkit-appearance: none;");
    expect(pageButton).toContain("align-items: center;");
    expect(pageButton).toContain("justify-content: center;");

    const pageIcon = readCssBlock(".book-nav-btn > svg");
    expect(pageIcon).toContain("display: block;");
    expect(pageIcon).toContain("width: 21px;");
    expect(pageIcon).toContain("height: 21px;");
  });
});

describe("mobile protagonist relationship control", () => {
  it("keeps the native picker semantics with a custom closed-state appearance", () => {
    expect(castSource).toContain('aria-label={t("角色类型", "Role")}');
    expect(castSource).toContain('className={styles.select}');
    const select = readCssBlock(".select", castStyles);
    expect(select).toContain("-webkit-appearance: none;");
    expect(select).toContain("padding-right: 28px;");
    expect(select).toContain("background-image:");
  });
});

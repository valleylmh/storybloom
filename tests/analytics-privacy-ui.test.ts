import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layoutSource = readFileSync(
  new URL("../src/app/layout.tsx", import.meta.url),
  "utf8",
);
const managerSource = readFileSync(
  new URL(
    "../src/components/analytics/AnalyticsConsentManager.tsx",
    import.meta.url,
  ),
  "utf8",
);
const privacySource = readFileSync(
  new URL("../src/app/privacy/page.tsx", import.meta.url),
  "utf8",
);
const footerSource = readFileSync(
  new URL("../src/components/layout/Footer.tsx", import.meta.url),
  "utf8",
);
const clarityPath = new URL(
  "../src/components/analytics/ClarityAnalytics.tsx",
  import.meta.url,
);

describe("analytics privacy UI", () => {
  it("does not load analytics directly from the root layout", () => {
    expect(layoutSource).toContain("<AnalyticsConsentManager />");
    expect(layoutSource).toContain('data-clarity-mask="true"');
    expect(layoutSource).not.toContain('@vercel/analytics/next');
    expect(layoutSource).not.toContain("ClarityAnalytics");
    expect(layoutSource).not.toContain("a7s.ai/js");
    expect(layoutSource).not.toContain("window.a7s");
    expect(existsSync(clarityPath)).toBe(false);
  });

  it("silently loads only the A7s privacy SDK and keeps an opt-out", () => {
    const sdk = readFileSync(new URL("../src/lib/a7s.ts", import.meta.url), "utf8");
    const dependencies = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).dependencies;
    expect(dependencies).not.toHaveProperty("@vercel/analytics");
    expect(managerSource).not.toContain("@vercel/analytics");
    expect(managerSource).not.toContain("analytics-consent-banner");
    expect(managerSource).toContain("return null");
    expect(managerSource).toContain("syncA7s()");
    expect(sdk).toContain("a7s-quality-privacy.js");
    expect(sdk).toContain("dataset.cookieless");
    expect(sdk).toContain("dataset.beforeSend");
    expect(sdk).toContain('referrerPolicy = "no-referrer"');
    expect(sdk).not.toContain("dataset.debug");
  });

  it("provides a permanent withdrawal entry and explains the paused replay tool", () => {
    expect(privacySource).toContain("<AnalyticsPrivacyControls />");
    expect(privacySource).toContain("Microsoft Clarity 会话回放目前暂停接入");
    const english = readFileSync(new URL("../src/app/privacy/TrustLanguage.tsx", import.meta.url), "utf8");
    for (const source of [privacySource, english]) {
      expect(source).toContain("A7s");
      expect(source).not.toContain("Vercel Analytics");
    }
    expect(footerSource).toContain('/privacy#analytics-controls');
    expect(footerSource).toContain("分析设置");
  });
});

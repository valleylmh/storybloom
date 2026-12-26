import { describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_CONSENT_EVENT,
  ANALYTICS_CONSENT_STORAGE_KEY,
  ANALYTICS_CONSENT_VERSION,
  clearKnownAnalyticsCookies,
  isPublicAnalyticsPath,
  isPublicAnalyticsUrl,
  parseAnalyticsConsent,
  readAnalyticsConsent,
  writeAnalyticsConsent,
} from "@/lib/analytics-consent";

describe("analytics consent boundary", () => {
  it("distinguishes no stored choice from a stale consent record", () => {
    expect(readAnalyticsConsent({ getItem: () => null })).toBe("undecided");
    expect(
      parseAnalyticsConsent(
        JSON.stringify({
          version: "2026-07",
          status: "granted",
          updatedAt: "2026-08-15T00:00:00.000Z",
        }),
      ),
    ).toBeUndefined();
  });

  it("stores an explicit device choice without coupling it to authentication", () => {
    const setItem = vi.fn();
    const dispatch = vi.fn<(event: Event) => boolean>(() => true);
    const record = writeAnalyticsConsent("granted", {
      storage: { setItem },
      dispatch,
      now: new Date("2026-08-15T00:00:00.000Z"),
    });

    expect(record).toEqual({
      version: ANALYTICS_CONSENT_VERSION,
      status: "granted",
      updatedAt: "2026-08-15T00:00:00.000Z",
    });
    expect(setItem).toHaveBeenCalledWith(
      ANALYTICS_CONSENT_STORAGE_KEY,
      JSON.stringify(record),
    );
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
      type: ANALYTICS_CONSENT_EVENT,
    });
    expect(
      readAnalyticsConsent({
        getItem: () => JSON.stringify(record),
      }),
    ).toBe("granted");
  });

  it("allows only public content routes and rejects every family-sensitive path", () => {
    for (const path of [
      "/",
      "/en",
      "/skill",
      "/en/skill",
      "/library",
      "/library/xiyouji/shi-hou-chu-shi",
      "/inspiration",
      "/privacy",
      "/child-family-data",
    ]) {
      expect(isPublicAnalyticsPath(path)).toBe(true);
    }
    for (const path of [
      "/library/reading",
      "/library/my-books/private",
      "/en/library/reading",
      "/growth",
      "/me",
      "/me/growth",
      "/family",
      "/login",
      "/auth/callback",
      "/custom",
      "/s/private-share-id",
    ]) {
      expect(isPublicAnalyticsPath(path)).toBe(false);
    }
    expect(
      isPublicAnalyticsUrl(
        "https://storybloom.valleylmh.vip/library/xiyouji/shi-hou-chu-shi",
      ),
    ).toBe(true);
    expect(
      isPublicAnalyticsUrl(
        "https://storybloom.valleylmh.vip/me/growth?source=cloud",
      ),
    ).toBe(false);
    expect(
      isPublicAnalyticsUrl(
        "https://example.com/library/xiyouji/shi-hou-chu-shi",
        "https://storybloom.valleylmh.vip",
      ),
    ).toBe(false);
  });

  it("distinguishes public landing pages from private views sharing their path", () => {
    expect(isPublicAnalyticsUrl("/?utm_source=test&utm_campaign=spring")).toBe(true);
    for (const path of ["/?task=1", "/en?book=2", "/?growthVersion=3", "/#story-creation?idea=private", "/en#story-creation", "/library/my-books/123", "/en/library/my-books/123", "/library/%6dy-books/123", "/s/share"]) {
      expect(isPublicAnalyticsUrl(path), path).toBe(false);
    }
  });

  it("fails closed on unreadable or corrupt preferences", () => {
    expect(readAnalyticsConsent({ getItem() { throw Error("blocked"); } })).toBe("denied");
    expect(readAnalyticsConsent({ getItem: () => "{" })).toBe("denied");
  });

  it("clears known first-party session-replay cookies when consent is withdrawn", () => {
    const writeCookie = vi.fn();
    clearKnownAnalyticsCookies(writeCookie);
    expect(writeCookie).toHaveBeenCalledWith(
      "_clck=; Max-Age=0; Path=/; SameSite=Lax",
    );
    expect(writeCookie).toHaveBeenCalledWith(
      "_clsk=; Max-Age=0; Path=/; SameSite=Lax",
    );
  });
});

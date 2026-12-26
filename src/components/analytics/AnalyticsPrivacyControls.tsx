"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";
import { useEffect, useState } from "react";
import {
  observeAnalyticsPreference,
  analyticsEnabled,
  clearKnownAnalyticsCookies,
  isAnalyticsExcluded,
  writeAnalyticsConsent,
} from "@/lib/analytics-consent";

export default function AnalyticsPrivacyControls() {
  const { t } = useLocale();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [excluded, setExcluded] = useState(false);

  useEffect(() => {
    function refresh() {
      setEnabled(analyticsEnabled());
      setExcluded(isAnalyticsExcluded());
    }
    refresh();
    return observeAnalyticsPreference(refresh);
  }, []);

  function toggle() {
    if (enabled === null || excluded) return;
    writeAnalyticsConsent(enabled ? "denied" : "granted");
    if (enabled) clearKnownAnalyticsCookies();
  }

  return (
    <div className="analytics-privacy-controls">
      <p role="status">
        <strong>{t("当前浏览器", "This browser")}</strong>
        {enabled === null ? t("正在读取设置…", "Loading…")
          : excluded ? t("已排除 A7s 统计", "Excluded from A7s analytics")
          : enabled ? t("已开启匿名统计", "Analytics on")
          : t("已关闭匿名统计", "Analytics off")}
      </p>
      {!excluded && (
        <div>
          <button type="button" disabled={enabled === null} onClick={toggle}>
            {enabled ? t("关闭匿名分析", "Turn off analytics") : t("开启匿名分析", "Turn on analytics")}
          </button>
        </div>
      )}
      <small>
        {t("选择仅保存在此浏览器。清除网站数据后，公开页面会恢复默认统计。", "Your choice is saved in this browser. Clearing site data restores the default public analytics setting.")}
      </small>
    </div>
  );
}

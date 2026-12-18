"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import LocalGrowthJournal from "./LocalGrowthJournal";
import UnifiedGrowthLibrary from "./UnifiedGrowthLibrary";
import type { GrowthDataSource } from "./growth-source-model";

// Accept old source links while presenting one account shelf.
export default function AccountGrowthLibrary(_props: {
  requestedSource?: GrowthDataSource;
}) {
  const { t } = useLocale();
  const { session, loading } = useAuth();
  if (loading) {
    return (
      <p role="status" style={{ padding: "24px 0", textAlign: "center", color: "#827165", fontSize: "0.86rem" }}>
        {t("正在读取成长记录…", "Loading growth moments…")}
      </p>
    );
  }
  return session ? <UnifiedGrowthLibrary /> : <LocalGrowthJournal />;
}

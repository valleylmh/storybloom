"use client";
import { useMemo } from "react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useAuth } from "@/hooks/useAuth";
import LocalImportCard from "./LocalImportCard";
import { createAccountLocalImportController } from "./local-import-adapter";
import AccountSyncStatus from "@/components/sync/AccountSyncStatus";

export default function AccountSyncDetails() {
  const { t } = useLocale();
  const { supabase, session } = useAuth();
  const userId = session?.user.id;
  const controller = useMemo(
    () => (supabase && userId ? createAccountLocalImportController(supabase, userId) : null),
    [supabase, userId],
  );
  if (!session) {
    return null;
  }
  return (
    <section>
      <AccountSyncStatus />
      {controller && userId ? (
        <details id="local-data-import">
          <summary>{t("同步详情与版本冲突", "Sync details & version conflicts")}</summary>
          <LocalImportCard controller={controller} userId={userId} />
        </details>
      ) : null}
    </section>
  );
}

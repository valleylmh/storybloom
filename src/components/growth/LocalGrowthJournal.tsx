"use client";

import { useEffect, useState } from "react";
import { CaretDown, HardDrives } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { localGrowthRepository } from "@/lib/repositories/local-growth-repository";
import type { GrowthRecord } from "@/lib/growth-records";
import GrowthJournal from "./GrowthJournal";
import GrowthArchiveControls from "./GrowthArchiveControls";
import styles from "./GrowthJournal.module.css";

export default function LocalGrowthJournal() {
  const { t } = useLocale();
  const [records, setRecords] = useState<GrowthRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => {
      void localGrowthRepository
        .list()
        .then((rows) => {
          if (active) {
            setRecords(rows);
            setError(false);
          }
        })
        .catch(() => {
          if (active) setError(true);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    load();
    window.addEventListener("focus", load);
    window.addEventListener("storybloom:account-data-dirty", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("storybloom:account-data-dirty", load);
    };
  }, []);

  return (
    <main>
      <GrowthJournal records={records} loading={loading} local error={error} />
      <details className={styles.archiveCard}>
        <summary className={styles.archiveSummary}>
          <span className={styles.archiveTitle}>
            <HardDrives size={16} weight="duotone" aria-hidden="true" />
            <span>{t("本机记录备份与管理", "Local backup & management")}</span>
          </span>
          <CaretDown size={14} weight="bold" aria-hidden="true" />
        </summary>
        <div className={styles.archiveBody}>
          <GrowthArchiveControls
            onArchiveChanged={async () => {
              try {
                setRecords(await localGrowthRepository.list());
                setError(false);
              } catch {
                setError(true);
              }
            }}
          />
        </div>
      </details>
    </main>
  );
}

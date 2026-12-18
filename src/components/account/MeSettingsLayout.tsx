"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import styles from "./MyPreferencesHub.module.css";

type MobileSection = "root" | "data";

const MeSettingsSectionContext = createContext<{
  section: MobileSection;
  openDataSection: () => void;
  backToRoot: () => void;
}>({
  section: "root",
  openDataSection: () => undefined,
  backToRoot: () => undefined,
});

export function useMeSettingsSection() {
  return useContext(MeSettingsSectionContext);
}

export default function MeSettingsLayout({
  hub,
  details,
}: {
  hub: ReactNode;
  details: ReactNode;
}) {
  const { t } = useLocale();
  const [section, setSection] = useState<MobileSection>("root");

  const openDataSection = useCallback(() => {
    setSection("data");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  const backToRoot = useCallback(() => {
    setSection("root");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  return (
    <MeSettingsSectionContext.Provider
      value={{ section, openDataSection, backToRoot }}
    >
      <div className={styles.settingsLayout} data-mobile-section={section}>
        <div className={styles.hubSlot}>{hub}</div>
        <div className={styles.detailsSlot}>
          <div className={styles.mobileSubBar}>
            <button
              type="button"
              className={styles.mobileSubBackBtn}
              onClick={backToRoot}
              aria-label={t("返回我的", "Back to Me")}
            >
              <ArrowLeft size={20} weight="bold" aria-hidden="true" />
            </button>
            <h1 className={styles.mobileSubTitle}>
              {t("数据、同步与隐私", "Data, Sync & Privacy")}
            </h1>
          </div>
          {details}
        </div>
      </div>
    </MeSettingsSectionContext.Provider>
  );
}

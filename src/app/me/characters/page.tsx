"use client";

import { LocalizedText } from "@/components/i18n/LocalizedText";
import dynamic from "next/dynamic";
import AuthGate from "@/components/auth/AuthGate";
import styles from "@/components/account/Account.module.css";

const FamilyLibrary = dynamic(
  () => import("@/components/family/FamilyLibrary"),
  {
    ssr: false,
    loading: () => <div className={styles.inlineLoading}><LocalizedText zh="正在加载家庭角色" en="Loading characters…" /></div>,
  },
);

export default function MyCharactersPage() {
  return (
    <AuthGate
      next="/me/characters"
      loginVariant="family"
      inline
      className={styles.authGate}
      loadingFallback={(
        <div className={styles.inlineLoading}><LocalizedText zh="正在检查登录状态" en="Checking sign-in…" /></div>
      )}
    >
      <FamilyLibrary embedded />
    </AuthGate>
  );
}

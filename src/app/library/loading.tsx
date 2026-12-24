import { LocalizedText } from "@/components/i18n/LocalizedText";
import styles from "@/components/library/LibraryNavigation.module.css";

export default function LibraryLoading() {
  return (
    <main className={styles.loading} role="status">
      <LocalizedText zh="正在打开绘本馆…" en="Opening the library…" />
      <div aria-hidden="true"><i /><i /><i /><i /><i /></div>
    </main>
  );
}

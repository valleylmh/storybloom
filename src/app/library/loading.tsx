import styles from "@/components/library/LibraryNavigation.module.css";

export default function LibraryLoading() {
  return (
    <main className={styles.loading} role="status">
      正在打开绘本馆…
      <div aria-hidden="true"><i /><i /><i /><i /><i /></div>
    </main>
  );
}

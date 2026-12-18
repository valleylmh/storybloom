"use client";

import Link from "./LibraryLink";
import { useLocale } from "@/components/i18n/LocaleProvider";
import {
  getTopicEnglishName,
  topicPath,
  type LibraryTopic,
} from "@/lib/library/topics";
import styles from "./LibraryTopicLinks.module.css";

const KNOWN_EN_LABELS: Record<string, string> = {
  "按育儿情境找": "Browse by parenting moment",
  "相关绘本专题": "Related story collections",
};

export default function LibraryTopicLinks({
  topics,
  label,
  enLabel,
  showAll = false,
}: {
  topics: LibraryTopic[];
  label: string;
  enLabel?: string;
  showAll?: boolean;
}) {
  const { isEn, t } = useLocale();
  if (!topics.length) return null;
  const displayLabel = isEn ? (enLabel ?? KNOWN_EN_LABELS[label] ?? label) : label;
  return (
    <nav className={styles.topics} aria-label={displayLabel}>
      <strong>{displayLabel}</strong>
      <ul>
        {topics.map((topic) => (
          <li key={topic.id}>
            <Link href={topicPath(topic)}>
              {isEn ? getTopicEnglishName(topic.id, topic.name) : topic.name}
            </Link>
          </li>
        ))}
        {showAll ? (
          <li>
            <Link href={isEn ? "/en/library/topics" : "/library/topics"} className={styles.all}>
              {t("全部专题 →", "All topics →")}
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

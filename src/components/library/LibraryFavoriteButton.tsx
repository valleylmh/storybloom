"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { Heart } from "@phosphor-icons/react";
import { createFavoriteKey } from "@/lib/favorites";
import { useFavorites } from "@/hooks/useFavorites";
import { trackA7sEvent } from "@/lib/a7s";

export default function LibraryFavoriteButton({
  contentId,
  compact = false,
  toolbar = false,
}: {
  contentId: string;
  compact?: boolean;
  toolbar?: boolean;
}) {
  const { t } = useLocale();
  const { keys, toggle } = useFavorites();
  const active = keys.has(createFavoriteKey("library", contentId));

  return (
    <button
      type="button"
      className={`${toolbar ? "library-reader-icon-btn" : "library-favorite-button"} ${
        active ? "library-favorite-button-active" : ""
      } ${compact && !toolbar ? "library-favorite-button-compact" : ""}`}
      aria-pressed={active}
      aria-label={active ? t("取消收藏这本绘本", "Remove book from favorites") : t("收藏这本绘本", "Add book to favorites")}
      title={compact ? (active ? t("取消收藏", "Remove from favorites") : t("收藏", "Favorite")) : undefined}
      onClick={() => {
        const wasActive = active;
        toggle("library", contentId);
        if (!wasActive) {
          const [seriesId, bookId] = contentId.split("/");
          trackA7sEvent("library_book_favorited", {
            series_id: seriesId,
            book_id: bookId,
          });
        }
      }}
    >
      <Heart aria-hidden="true" weight={active ? "fill" : "regular"} />
      {compact ? null : active ? t("已收藏", "Saved") : t("收藏", "Favorite")}
    </button>
  );
}

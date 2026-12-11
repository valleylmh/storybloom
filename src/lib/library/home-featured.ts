import type { SiteLocale } from "@/lib/seo";
import { ENGLISH_BOOKS } from "./english-titles";
import { libraryBookPath } from "./paths";
import { libraryAssetUrl } from "@/lib/library-assets";

type HomeFeaturedLibraryBook = {
  id: string;
  seriesId: "chengyu" | "xiyouji" | "haoqi";
  seriesTitle: string;
  title: string;
  subtitle: string;
  href: string;
  coverImage: string;
  accent: string;
};

export type HomeFeaturedCard = Pick<HomeFeaturedLibraryBook, "seriesTitle" | "title" | "href" | "coverImage" | "accent">;

// Only the three localized cards are serialized into the client homepage.
export const HOME_FEATURED_LIBRARY_BOOKS: HomeFeaturedLibraryBook[] = [
  {
    id: "shou-zhu-dai-tu",
    seriesId: "chengyu",
    seriesTitle: "成语故事",
    title: "守株待兔",
    subtitle: "等来等去的农夫",
    href: "/library/chengyu/shou-zhu-dai-tu",
    coverImage: libraryAssetUrl("/library/chengyu/shou-zhu-dai-tu/1.webp"),
    accent: "#b04a2f",
  },
  {
    id: "tian-kong-wei-shen-me-shi-lan-se",
    seriesId: "haoqi",
    seriesTitle: "好奇为什么",
    title: "天空为什么是蓝色的",
    subtitle: "阳光和空气的魔术",
    href: "/library/haoqi/tian-kong-wei-shen-me-shi-lan-se",
    coverImage: libraryAssetUrl("/library/haoqi/tian-kong-wei-shen-me-shi-lan-se/1.webp"),
    accent: "#b98346",
  },
  {
    id: "shi-hou-chu-shi",
    seriesId: "xiyouji",
    seriesTitle: "西游记",
    title: "石猴出世",
    subtitle: "花果山上蹦出的小猴王",
    href: "/library/xiyouji/shi-hou-chu-shi",
    coverImage: libraryAssetUrl("/library/xiyouji/shi-hou-chu-shi/1.webp"),
    accent: "#5c7560",
  },
];

const ENGLISH_SHELF_LABELS = {
  chengyu: "Chinese idioms",
  haoqi: "Science stories",
  xiyouji: "Journey to the West",
};

export function getHomeFeaturedLibraryBooks(locale: SiteLocale): HomeFeaturedCard[] {
  return HOME_FEATURED_LIBRARY_BOOKS.map((book) => ({
    coverImage: book.coverImage,
    accent: book.accent,
    seriesTitle: locale === "en" ? ENGLISH_SHELF_LABELS[book.seriesId] : book.seriesTitle,
    title: locale === "en" ? ENGLISH_BOOKS[`${book.seriesId}/${book.id}`].title : book.title,
    href: libraryBookPath(book, locale),
  }));
}

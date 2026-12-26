"use client";
import { giftCopy } from "@/components/gifts/english";
import { useLocale } from "@/components/i18n/LocaleProvider";
import Image from "next/image";
import Link from "next/link";
import { illustratedGifts } from "@/components/gifts/illustrated-gifts";
import styles from "./page.module.css";
import { libraryAssetUrl } from "@/lib/library-assets";

const books = [
  {
    id: "summer-pocket",
    title: "把夏天装进口袋",
    theme: "毕业纪念",
    detail: "10 页 · 图文一体",
    description: "把第一次勇敢、最好的朋友和舍不得的告别，留成一份毕业礼物。",
    image: "/gift-books/summer-pocket/cover.webp",
  },
  ...illustratedGifts.map((book) => ({
    id: book.slug,
    title: book.title,
    theme: book.theme,
    detail: "10 页 · 图文一体",
    description: book.description.replaceAll("\n", ""),
    image: `/gift-books/${book.slug}/cover.webp`,
  })),
  {
    id: "city-motors",
    title: "城市汽车小队",
    theme: "好奇心收藏",
    detail: "26 个故事 · 全集典藏版",
    description: "跟着安安探索城市交通与工程，把爱问为什么的日子装进一本书。",
    image: libraryAssetUrl("/library/qiche/hong-lu-deng-wei-shen-me-hui-bian-se/1.webp"),
  },
  {
    id: "journey-to-the-west",
    title: "西游记",
    theme: "东方经典",
    detail: "60 回 · 全集典藏版",
    description: "从石猴出世到五圣成真，跟着悟空走过千山，读懂勇敢与陪伴。",
    image: libraryAssetUrl("/library/xiyouji/shi-hou-chu-shi/1.webp"),
  },
];

export default function Gifts() {
  const {isEn,t} = useLocale();
  const collection = isEn ? books.map(book => ({ ...book, ...giftCopy[book.id] })) : books;
  return (
    <div data-gift-module>
      <main className={styles.page}>
        <nav className={styles.nav} aria-label={t("精品绘本导航","Gift navigation")}>
          <Link href={isEn ? "/en" : "/"} className={styles.brand}>STORYBLOOM <span>{t("精品绘本", "Gifts")}</span></Link>
          <Link href="/custom">{t("绘本定制 ↗","Custom books ↗")}</Link>
        </nav>
        <header className={styles.header}>
          <p>STORIES WORTH KEEPING</p>
          <h1>{t("每一本，都值得珍藏。","Stories to keep.")}</h1>
          <span>{t("翻开一个故事，送出一份心意。","Gift a story to someone you love. These books are in Chinese.")}</span>
        </header>
        <section aria-labelledby="gift-collection-title">
          <div className={styles.collectionHeading}><h2 id="gift-collection-title">{t("全部精品绘本","All gift books")}</h2><span>{books.length} {t("本作品","books")}</span></div>
          <div className={styles.grid}>
            {collection.map((book) => (
              <article key={book.id} className={styles.card}>
                <Link href={`/gifts/${book.id}`} className={styles.bookLink} aria-label={t(`打开绘本《${book.title}》`, `Open ${book.title}`)}>
                  <div className={styles.coverStage}>
                    <div className={`${styles.cover} ${(book.id === "city-motors" || book.id === "journey-to-the-west") ? `${styles.cityCover} ${book.id === "journey-to-the-west" ? styles.journeyCover : ""}` : ""}`}>
                      {(book.id === "city-motors" || book.id === "journey-to-the-west") ? <div className={styles.cityTitle}><small>STORYBLOOM</small><strong>{book.title}</strong><span>{book.detail}</span></div> : null}
                      <Image src={book.image} alt={book.title} width={book.id === "city-motors" ? 1200 : 1086} height={book.id === "city-motors" || book.id === "journey-to-the-west" ? 1200 : 1448} sizes="(max-width: 720px) 40vw, 240px" />
                      {(book.id === "city-motors" || book.id === "journey-to-the-west") ? <span className={styles.imprint}>{isEn ? "Chinese edition" : book.id === "journey-to-the-west" ? "从石猴出世，到五圣成真" : "给小小探索家的城市发现之旅"}</span> : null}
                    </div>
                  </div>
                  <div className={styles.copy}>
                    <span className={styles.theme}>{book.theme}</span>
                    <h3>{book.title}</h3>
                    <span className={styles.detail}>{book.detail}</span>
                    <p>{book.description}</p>
                    <span className={styles.read}>{t("打开绘本","Open book")} <span aria-hidden="true">↗</span></span>
                  </div>
                </Link>
              </article>
            ))}
          </div>
        </section>
        {process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" && <section className={styles.custom} aria-labelledby="gift-custom-title">
          <div><h2 id="gift-custom-title">{t("定制属于你的绘本","Create your own book")}</h2><p>{t("把名字、共同经历和祝福，写进下一本值得珍藏的故事。","Add a name, memories and wishes to your next story.")}</p></div>
          <Link href="/custom">{t("了解绘本定制 ↗","Explore custom books ↗")}</Link>
        </section>}
        <footer className={styles.footer}><span>STORYBLOOM · {t("让心意，有一本书的模样。","Give a story.")}</span><Link href="/privacy">{t("隐私与数据","Privacy and data")}</Link></footer>
      </main>
    </div>
  );
}

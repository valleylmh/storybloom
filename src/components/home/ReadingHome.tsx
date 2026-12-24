import Link from "next/link";
import Image from "next/image";
import { getHomeFeaturedLibraryBooks } from "@/lib/library/home-featured";
import styles from "./ReadingHome.module.css";

export default function ReadingHome({ en = false }: { en?: boolean }) {
  const library = en ? "/en/library" : "/library";
  return <main className={styles.home} lang={en ? "en" : "zh-CN"}>
    <nav><strong>StoryBloom</strong>
      <Link href={en ? "/" : "/en"}>{en ? "中文" : "EN"}</Link>
      <Link href={library}>{en ? "Library" : "绘本馆"}</Link>
      <Link href={library + "/topics"}>{en ? "Topics" : "精选专题"}</Link>
    </nav>
    <section>
      <div><small>{en ? "STORYBLOOM  /  READ TOGETHER" : "STORYBLOOM　/　亲子共读"}</small>
        <h1>{en ? "A story to share tonight" : "今晚，一起读本绘本"}</h1>
        <p>{en ? "Explore bilingual stories, turn the pages and listen together." : "翻开中英双语绘本，听一段故事，陪孩子一起发现世界。"}</p>
        <Link className={styles.button} href={library}>{en ? "Explore the library" : "进入绘本馆"}　→</Link>
        <p className={styles.notice}>{en ? "The library is open. Story creation and account services are temporarily unavailable." : "绘本馆可正常阅读。故事创作和账号服务暂时维护中。"}</p>
      </div>
      <div className={styles.books}>{getHomeFeaturedLibraryBooks(en ? "en" : "zh").map((book,i)=>
        <Link href={book.href} key={book.href}>
          <Image priority={i===0} src={book.coverImage} alt={book.title} width={380} height={380}/>
          <span>{book.seriesTitle}</span><strong>{book.title}</strong>
        </Link>)}</div>
    </section>
  </main>;
}

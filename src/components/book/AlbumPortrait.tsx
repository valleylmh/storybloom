import { Fragment } from "react";
import { bilingualPairs, captionStyle, fontOptions, paperThemes, type Album, type CopyLanguage } from "@/lib/story-edition";
import styles from "./StoryWorkbench.module.css";

export function AlbumPortrait({ book, selected, phoneReading, en }: {
  book: Album; selected: number; phoneReading: boolean; en: boolean;
}) {
  const design = book.edition;
  const theme = paperThemes[design.theme];
  const layout = design.layouts[selected - 1];
  const page = book.pages[selected - 1];
  const hasImage = page?.imageUrl;
  if (!hasImage) return null;
  const phoneCopy = (language: CopyLanguage) => {
    const style = captionStyle(design, selected, language, !!page?.zhText);
    return {
      fontFamily:fontOptions[style.font].family,
      fontSize: phoneReading ? (language === "zh" ? 19 : 17) : Math.max(12,style.size * (language === "zh" ? .33 : .39)),
      color: phoneReading ? "inherit" : style.color,
      fontWeight:language === "zh" ? fontOptions[style.font].weight : 400,
    };
  };
  return <article className={styles.portrait} data-layout={layout} style={{
    background: layout === "night" ? "#192a44" : theme.paper,
    color: layout === "night" ? "#fff8e6" : theme.ink,
  }}>
    <img src={hasImage} style={{objectPosition: "50% " + design.focusY[selected-1] + "%"}}
      alt={en ? "Illustration " + selected : "第 " + selected + " 页插图"} />
    <div className={styles.portraitText}>
      {bilingualPairs(page.zhText,page.enText).map((row,index) => <Fragment key={index}>
        {row.zh && <p lang="zh" style={phoneCopy("zh")}>{row.zh}</p>}
        {row.en && <p lang="en" style={phoneCopy("en")}>{row.en}</p>}
      </Fragment>)}
    </div>
  </article>;
}

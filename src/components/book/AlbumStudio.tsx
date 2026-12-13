"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, CaretDown, CaretLeft, CaretRight, Check, DownloadSimple, SpinnerGap } from "@phosphor-icons/react";
import {
  albumOpenings, applyInteriorStyle, arrangeCaptions, captionStyle, changeFont, coverLayouts, loneSinglePartner, moveCaption, fontOptions, isOverprint, isPanorama,
  normalizeEdition, openingFor, pageRange, setCaption, setPageSpan, turnTo, minTextSize, maxTextSize,
  pageLayouts, paperThemes, typefaces, updateLayout, type CopyLanguage, type CaptionStyle,
  type CoverLayout, type Edition, type PaperTheme, type Typeface,
} from "@/lib/story-edition";
import { downloadAlbum } from "@/lib/story-edition-canvas";
import { AlbumPage } from "./AlbumPage";
import type { GenerateResponse } from "@/types";
import StudioDialog from "./StudioDialog";
import styles from "./StoryWorkbench.module.css";

const layoutNames = {
  overlay: ["图上文字", "Text on art"], note: ["浮光纸笺", "Note on art"],
  top: ["上文下图", "Text above"], bottom: ["上图下文", "Text below"],
  left: ["左图右文", "Art left"], right: ["左文右图", "Art right"], arch: ["拱窗", "Arch"],
  gallery: ["拾光相册", "Album"], night: ["星夜", "Night"],
};
const coverLayoutNames: Record<CoverLayout, [string, string]> = {
  arch: ["典藏拱窗", "Arch"],
  full: ["满幅出血", "Full bleed"],
  band: ["温润书腰", "Obi band"],
  frame: ["留白画框", "Framed"],
  circle: ["圆窗徽章", "Medallion"],
};

export function pageName(n: number, en: boolean, totalPages = 8) {
  if (n === 0) return en ? "Cover" : "封面";
  if (n > totalPages) return en ? "Back cover" : "封底赠言";
  return en ? "Page " + n : "第 " + n + " 页";
}
function FontPicker({ value, en, select, language }: {
  value: Typeface; en: boolean; language?: CopyLanguage; select: (face: Typeface, all: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const name = (key: Typeface) => en ? fontOptions[key].en : fontOptions[key].name;
  const label = en ? "Font" : "字体";
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!field.current?.contains(event.target as Node)) setOpen(false);
    };
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",close,true);
    return () => {
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("keydown",close,true);
    };
  }, [open]);
  function choose(key: Typeface, all = false) {
    setOpen(false);
    select(key, all);
    trigger.current?.focus({preventScroll:true});
  }
  return <div ref={field} className={styles.fontPicker}>
    <span>{label}</span>
    <button ref={trigger} className={styles.fontTrigger} aria-label={label + " · " + name(value)}
      aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <span style={{fontFamily:fontOptions[value].sample}}>{en ? "Moon" : "月亮 Aa"}</span>
      {name(value)}<CaretDown />
    </button>
    {open && <div role="group" aria-label={en ? "Choose font" : "选择字体"} className={styles.fontMenu}>
      {typefaces.map(key => <button key={key} aria-pressed={key === value} aria-label={name(key)} onClick={() => choose(key)}>
        <span style={{fontFamily:fontOptions[key].sample}}>{en ? "Moon" : "月亮 Aa"}</span>
        {name(key)}{value === key && <Check weight="bold"/>}
      </button>)}
      <button className={styles.textButton} onClick={() => choose(value,true)}>
        {language ? (en ? "Use for all "+(language === "zh" ? "Chinese" : "English")+" text" :
          "将此字体用于全部内页"+(language === "zh" ? "中文" : "英文")) :
          (en ? "Use this font throughout the book" : "仅将当前字体应用到全书")}
      </button>
    </div>}
  </div>;
}

export default function AlbumStudio({ story, initial, en, onClose, onSave, initialLanguage }: {
  initialLanguage?: CopyLanguage;
  story: GenerateResponse; initial: number; en: boolean; onClose: () => void;
  onSave: (title: string, edition: Edition, selected: number) => void;
}) {
  const totalPages = story.pages.length;
  const backCover = totalPages + 1;
  const [design, setDesign] = useState(() => normalizeEdition(story.edition, story.input.dedication, totalPages));
  const [title, setTitle] = useState(story.coverTitle);
  const [n, setPage] = useState(initial);
  const [exporting, setExporting] = useState(0);
  const [error, setError] = useState("");
  const [finished, setFinished] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [applied, setApplied] = useState("");
  const [panel, setPanel] = useState<"layout" | "placement" | "type">(initialLanguage ? "type" : "layout");
  const [language, setLanguage] = useState<CopyLanguage>(initialLanguage ?? (en ? "en" : "zh"));
  const [moves, setMoves] = useState<Edition[]>([]);
  const proofNav = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = proofNav.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current=page]');
    if (nav && active && nav.scrollWidth > nav.clientWidth) nav.scrollLeft +=
      active.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - active.offsetWidth) / 2;
  }, [n]);
  function dismiss() {
    if (exporting) return;
    const changed = title.trim() !== story.coverTitle ||
      JSON.stringify(normalizeEdition(design, design.dedication, totalPages)) !== JSON.stringify(normalizeEdition(story.edition, story.input.dedication, totalPages));
    if (changed && !finished) setConfirmClose(true);
    else onClose();
  }
  const t = (zh: string, english: string) => en ? english : zh;
  const missing = story.pages.filter(page => page.imageStatus !== "complete" || !page.imageUrl);
  const i = n-1;
  const layout = design.layouts[i], size = design.sizes[i];
  const interior = n > 0 && n <= totalPages;
  const openings = albumOpenings(design);
  const group = openingFor(design,n);
  const partner = interior ? loneSinglePartner(design, n) : null;
  const page = story.pages[i];
  const lang: CopyLanguage = !page?.zhText ? "en" : !page.enText ? "zh" : language;
  const bilingual = !!page?.zhText && !!page?.enText;
  const separate = !!design.captions[i]?.separate;
  const liveStyle = interior ? captionStyle(design,n,lang,!!page?.zhText) : undefined;
  function style(patch: CaptionStyle) { change(setCaption(design,n,lang,patch)); }
  const fontPicker = <FontPicker key={n+"-"+lang} value={liveStyle?.font ?? design.fonts[n]}
    language={interior ? lang : undefined} en={en} select={(key, all) => {
      change(interior ? setCaption(design,n,lang,{font:key},all) : changeFont(design,n,key,all));
      if (all) setApplied(interior ? t("已统一内页的"+(lang === "zh" ? "中文" : "英文")+"字体。","Font applied to this language on all pages.") :
        t("字体已应用到封面、内页和封底。","Font applied to the entire book."));
    }}/>;
  const album = { coverTitle: title.trim(), pages: story.pages, edition: design };
  function change(next: Partial<Edition>) {
    setMoves(previous => [...previous.slice(-29), design]);
    setDesign(previous => ({ ...previous, ...next }));
    setConfirmClose(false);
    setApplied("");
    setFinished(false);
    setError("");
  }
  function jump(page: number) { setPanel("layout"); setApplied(""); setPage(page); setError(""); setZoom(false); }
  function undo() {
    const prior = moves.at(-1);
    if (!prior) return;
    setDesign(prior);
    setMoves(moves.slice(0,-1));
    setApplied(""); setError(""); setFinished(false);
    if (panel === "placement" && !isPanorama(prior.layouts[i]) && prior.spans[i] !== 1) setPanel("layout");
  }
  const swipe = useRef<{ x: number; y: number }>();
  useEffect(() => {
    const navigate = (e: KeyboardEvent) => {
      if (exporting || zoom || (e.target instanceof HTMLElement && e.target.closest("textarea,input,select"))) return;
      if (e.key === "ArrowRight" && n < 9) { e.preventDefault(); jump(turnTo(design,n,1)); }
      if (e.key === "ArrowLeft" && n > 0) { e.preventDefault(); jump(turnTo(design,n,-1)); }
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [n, zoom, exporting, design]);
  function save() {
    if (!title.trim()) { jump(0); setError(t("请先取个书名。", "Give your book a title.")); return false; }
    onSave(title.trim(), normalizeEdition(design, design.dedication, totalPages), n);
    return true;
  }
  async function download() {
    if (!save()) return;
    setExporting(1);
    setError("");
    try {
      setApplied("");
      await downloadAlbum(album, en, setExporting);
      setFinished(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("导出失败，请重试", "Export failed. Please retry."));
    } finally { setExporting(0); }
  }

  return <StudioDialog title={t("绘本成册", "Make a book")} wide locked={!!exporting} en={en} onClose={dismiss}>
    <div className={styles.album}>
      <div className={styles.proof}>
        <div className={styles.zoomPort} data-zoom={zoom}
          onTouchStart={e => { swipe.current = zoom || e.touches.length !== 1 ? undefined :
            { x:e.touches[0].clientX, y:e.touches[0].clientY }; }}
          onTouchEnd={e => {
            const start = swipe.current; swipe.current = undefined;
            if (!start || !e.changedTouches.length) return;
            const dx = e.changedTouches[0].clientX - start.x;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.changedTouches[0].clientY-start.y)*1.5) {
              jump(turnTo(design,n,dx<0 ? 1 : -1));
            }
          }}>
          <AlbumPage book={album} n={n} en={en} animate zoomed={zoom}
            selectedLanguage={panel === "type" ? lang : undefined}
            onFocusPage={p => { setPage(p); setPanel("layout"); }}
            onPick={(p,l) => { setLanguage(l); setPage(p); setPanel("type"); }}
            onMove={exporting ? undefined : (p,l,point) => {
              if (l !== "pair") setLanguage(l);
              setPage(p);
              change(moveCaption(design,p,l,point));
            }}/>

        </div>
        <button className={styles.zoom} onClick={() => setZoom(!zoom)}>{zoom ? t("缩小校样","Zoom out") : t("放大校样","Zoom in")}</button>
        <nav ref={proofNav} className={styles.proofNav} aria-label={t("成册翻页", "Book pages")}>
          <button disabled={n === 0} className={styles.icon} aria-label={t("上一页","Previous page")} onClick={() => jump(turnTo(design,n,-1))}><CaretLeft /></button>
          {Array.from({ length: totalPages + 2 }, (_, i) =>
            <button key={i} aria-current={i === n ? "page" : undefined} onClick={() => jump(i)}
              aria-label={pageName(i, en, totalPages)}>{i === 0 ? t("封面","Cover") : i === backCover ? t("封底","Back") : i}</button>)}
          <button disabled={n === backCover} className={styles.icon} aria-label={t("下一页","Next page")} onClick={() => jump(turnTo(design,n,1))}><CaretRight /></button>
        </nav>
        {interior && <div className={styles.proofInfo}>
          <span>{pageRange(group,en,totalPages)} · {t("第 "+openings.findIndex(g => g.includes(n))+" / "+(openings.length-2)+" 组", "View "+openings.findIndex(g => g.includes(n))+" / "+(openings.length-2))}</span>
          <button className={styles.textButton} disabled={!moves.length || !!exporting} onClick={undo}>{t("撤销调整","Undo")}</button>
        </div>}
      </div>
      <fieldset disabled={!!exporting} className={styles.form + " " + styles.designForm} data-panel={interior ? panel : undefined}>
        <strong>{pageName(n,en,totalPages)} · {n === 0 ? t("把名字写在书上","Make it yours") : n === backCover ? t("写给未来的你","A note for later") : t("页面设计","Page design")}</strong>
        {n === 0 ? <>
          <label>{t("书名","Title")}<input value={title} maxLength={120} onChange={e => { setTitle(e.target.value); setFinished(false); }} /></label>
          <label>{t("作者署名","Byline")}<input value={design.byline} maxLength={48} onChange={e => change({byline:e.target.value})}
            placeholder={t("例如，安安和妈妈一起创作","e.g. By Ana & Mum")} /></label>
          <label>{t("选择封面插图","Cover art")}<select value={design.cover} onChange={e => change({cover:+e.target.value})}>
            {story.pages.map(p => <option key={p.page} value={p.page}>{pageName(p.page,en,totalPages)}</option>)}
          </select></label>
          <div className={styles.coverLayouts} role="group" aria-label={t("封面版式","Cover layout")}>
            {coverLayouts.map(item => <button key={item} aria-pressed={item === design.coverLayout}
              onClick={() => change({coverLayout:item})}>
              <i data-cover-layout={item} style={{color:paperThemes[design.theme].ink}} />
              {coverLayoutNames[item][Number(en)]}
            </button>)}
          </div>
        </> : n === backCover ? <label>{t("给读这本书的人留句话","Dedication")}
          <textarea rows={5} maxLength={180} value={design.dedication} onChange={e => change({dedication:e.target.value})}
            placeholder={t("亲爱的你，还记得我们一起……","One day, when we read this together…")} /></label> : <>
          <div className={styles.designTabs} role="group" aria-label={t("设计工具","Design controls")}>
            <button aria-pressed={panel === "layout"} onClick={() => setPanel("layout")}>{t("版式","Layout")}</button>
            <button aria-pressed={panel === "type"} onClick={() => setPanel("type")}>{t("中英文字","Type")}</button>
            {(isPanorama(layout) || design.spans[i] === 1) && <button aria-pressed={panel === "placement"} onClick={() => setPanel("placement")}>
              {t("取景与位置","Position")}
            </button>}
          </div>
          {panel === "layout" && <>
            <div className={styles.segment} role="group" aria-label={t("本页占幅","Page width")}>
              <button aria-pressed={design.spans[i] === 1} onClick={() => change(setPageSpan(design,n,1))}>{t("单页","Single page")}</button>
              <button aria-pressed={design.spans[i] === 2} onClick={() => change(setPageSpan(design,n,2))}>{t("跨页","Full spread")}</button>
            </div>
            {partner !== null && <div className={styles.pairHint}>
              <span>{t("当前为单独单页，左侧已自动配留白装饰页；把相邻页也设为单页即可左右合排。","Lone single page: a decorative blank page fills the left. Set an adjacent page to single to pair them.")}</span>
              <button className={styles.textButton} onClick={() => {
                change(setPageSpan(design, partner, 1));
                setApplied(t("第 " + Math.min(n, partner) + "–" + Math.max(n, partner) + " 页已左右合排。",
                  "Pages " + Math.min(n, partner) + "–" + Math.max(n, partner) + " are now paired."));
              }}>{t("将第 " + partner + " 页也设为单页","Also set page " + partner + " to single")}</button>
            </div>}
            <div className={styles.layouts} role="group" aria-label={t("本页版式","Page layout")}>
              {pageLayouts.map(item => <button key={item} aria-pressed={item === layout}
                onClick={() => change(updateLayout(design,n,item,size))}>
                <i data-layout={item} style={{color:paperThemes[design.theme].ink}} />
                {layoutNames[item][Number(en)]}
              </button>)}
            </div>
            <button className={styles.textButton} onClick={() => {
              change(setPageSpan(design,n,1,true));
              const pairedViews = Math.ceil(totalPages / 2);
              setApplied(t(`正文已排成 ${pairedViews} 组，每组左右各一页。`, `${totalPages} pages paired into ${pairedViews} spreads.`));
            }}>{t(`全部改为单页 · ${totalPages} 页合成 ${Math.ceil(totalPages / 2)} 组`, `Pair ${totalPages} single pages into ${Math.ceil(totalPages / 2)} spreads`)}</button>
          </>}
          {panel === "placement" && <>
            <label className={styles.crop}>{t("上下取景","Vertical crop")}
              <input type="range" min="0" max="100" value={design.focusY[i]} onChange={event => {
                const next = Number(event.target.value);
                change({ focusY: design.focusY.map((value,k) => k === i ? next : value) });
              }}/>
            </label>
            {isOverprint(layout) && <button className={styles.textButton} onClick={() => {
              change(arrangeCaptions(design,n,{pairedPoint:undefined,
                zh:{...design.captions[i].zh,point:undefined},en:{...design.captions[i].en,point:undefined}}));
            }}>{t("重置本页文字位置","Reset text positions")}</button>}
          </>}
          {panel === "type" && liveStyle && <>
            <div className={styles.segment} role="group" aria-label={t("文字语言","Text language")}>
              {page.zhText && <button aria-pressed={lang === "zh"} onClick={() => setLanguage("zh")}>中文</button>}
              {page.enText && <button aria-pressed={lang === "en"} onClick={() => setLanguage("en")}>English</button>}
            </div>
            {fontPicker}
            <label className={styles.typeControl}>{t("字号","Size")}
              <input type="range" min={minTextSize} max={maxTextSize} value={liveStyle.size} onChange={e => style({size:+e.target.value})}/>
              <output>{liveStyle.size}</output>
            </label>
            {isOverprint(layout) && <label className={styles.typeControl}>{t("行宽","Width")}
              <input type="range" min={25} max={87} value={liveStyle.width} onChange={e => style({width:+e.target.value})}/>
              <output>{liveStyle.width}%</output>
            </label>}
            <div className={styles.inkChoice}>
              <strong>{t("字色","Color")}</strong>
              {["#ffffff","#ffdc82","#f59b89","#253c35","#28233b"].map(color =>
                <button key={color} aria-label={color} style={{background:color}} aria-pressed={liveStyle.color === color}
                  onClick={() => style({color})}/>)}
              <input type="color" aria-label={t("自定义字色","Custom text color")} value={liveStyle.color} onChange={e => style({color:e.target.value})}/>
            </div>
            <button className={styles.textButton} onClick={() => style({color:undefined,size:undefined,font:undefined,width:undefined,point:undefined})}>
              {t("恢复"+(lang === "zh" ? "中文" : "英文")+"默认样式","Restore language defaults")}
            </button>
          </>}
          {isOverprint(layout) && bilingual && panel !== "layout" &&
            <div className={styles.segment} role="group" aria-label={t("双语排版","Bilingual layout")}>
              <button aria-pressed={!separate} onClick={() => change(arrangeCaptions(design,n,{separate:false}))}>
                {t("上中下英","Chinese above English")}
              </button>
              <button aria-pressed={separate} onClick={() => change(arrangeCaptions(design,n,{separate:true}))}>
                {t("分开拖动","Move separately")}
              </button>
            </div>}
          {isOverprint(layout) && <p className={styles.moveTip}>
            {bilingual && !separate
              ? t("中文在上，英文在下。拖动任意一行，两行一起移动。","Chinese first, English below. Drag either line to move both.")
              : t("直接拖动图上的文字，点按调整样式。","Drag text to move it or tap to edit its style.")}
          </p>}
        </>}
        {!interior && fontPicker}
        {(!interior || panel === "layout") && <div className={styles.swatches}><span>{t("全书配色","Palette")}</span>
          {(Object.keys(paperThemes) as PaperTheme[]).map(key => <button key={key}
            title={en ? paperThemes[key].en : paperThemes[key].name} aria-label={en ? paperThemes[key].en : paperThemes[key].name}
            aria-pressed={design.theme === key} style={{background:paperThemes[key].ink}} onClick={() => change({theme:key})}>
            {design.theme === key && <Check weight="bold"/>}</button>)}
        </div>}
        {interior && panel !== "placement" && <button className={styles.textButton} onClick={() => {
          change(applyInteriorStyle(design,n));
          setApplied(t("内页已统一设计，各页取景保留。","Applied to all story pages. Each crop was preserved."));
        }}>{t("将本页设计应用到全部内页","Apply this design to all story pages")}</button>}
        {n === 0 && <button className={styles.textButton} onClick={() => jump(backCover)}>{t("给这本书写赠言","Write a dedication")}<ArrowRight /></button>}
      </fieldset>
    </div>
    <footer className={styles.dialogActions} data-confirm={confirmClose}>
      {confirmClose ? <>
        <span className={styles.hint}>{t("设计有改动，要保存后再离开吗？","Save changes before leaving?")}</span>
        <button onClick={() => setConfirmClose(false)}>{t("继续设计","Keep editing")}</button>
        <button onClick={onClose}>{t("放弃设计","Discard")}</button>
        <button className={styles.primary} onClick={() => {setConfirmClose(false); if(save()) onClose();}}>{t("保存设计","Save design")}</button>
      </> : <>
      <span className={error ? styles.warning : styles.hint} role="status"
        data-summary={!error && !applied && !missing.length && !finished}>
        {error || applied || (missing.length ? t("还差 "+missing.length+" 张插图，可以先保存设计。","Waiting for "+missing.length+" illustrations. Save your design now.")
          : finished ? t("你的绘本已成册，PDF 已生成。","Your book is ready.") : t(totalPages+" 页故事 · "+(openings.length-2)+" 组内页 · 含封面封底共 "+openings.length+" 页 PDF", totalPages+" story pages · "+(openings.length-2)+" views · "+openings.length+" PDF pages with covers"))}
      </span>
      <button disabled={!!exporting} onClick={() => { if (save()) onClose(); }}>{t("保存设计","Save design")}</button>
      <button className={styles.primary} disabled={!!missing.length || !!exporting} onClick={download}>
        {exporting ? <><SpinnerGap className={styles.spin}/>{exporting}/{openings.length}</> : <><DownloadSimple />{t("下载 PDF","Download PDF")}</>}
      </button>
      </>}
    </footer>
  </StudioDialog>;
}

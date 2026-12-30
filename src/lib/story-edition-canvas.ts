import { createImage, roundedRect, sanitizeFileName, downloadBlob } from "./social-share";
import {
  albumOpenings, bilingualPairs, captionStyle, fontOptions, getAlbumImage, isOverprint, isPanorama, paperThemes,
  type Album, type CaptionPoint, type CopyLanguage, type Typeface,
} from "./story-edition";

const W = 1800, H = 1000;
const serif = fontOptions.serif.family;
const sans = fontOptions.sans.family;

export class EditionFontError extends Error {}
const loadedEditionFonts = new Set<Typeface>();
async function loadEditionFont(font: Typeface, en: boolean) {
  const { web, name, en: english } = fontOptions[font];
  if (!web || loadedEditionFonts.has(font)) return;
  // Canvas does not trigger a new draw when a web font finishes loading.
  // Wait for the chosen face before measuring, wrapping or exporting.
  const loaded = await document.fonts.load("400 48px " + web, "月亮 Aa").catch(() => []);
  if (!loaded.length) throw new EditionFontError(en
    ? "Could not load " + english + ". Retry or choose a system font."
    : name + "加载失败，请重试或改用系统字体。");
  loadedEditionFonts.add(font);
}
type Pen = CanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };

function star(c: Pen, x: number, y: number, r: number, color: string) {
  c.save();
  c.translate(x, y);
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.lineTo(0, -r);
    c.quadraticCurveTo(0, 0, r, 0);
    c.rotate(Math.PI / 2);
  }
  c.fill();
  c.restore();
}
function ornament(c: Pen, x: number, y: number, color: string) {
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.beginPath();
  for (const dir of [-1, 1]) {
    c.moveTo(x + dir * 38, y);
    c.lineTo(x + dir * 106, y);
  }
  c.stroke();
  star(c, x, y, 20, color);
}

// Keep English words, CJK closing punctuation and explicit line breaks intact.
export function editionLines(value: string, width: number, measure: (text: string) => number) {
  const output: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = "";
    const words = paragraph.match(/[\p{Script=Latin}\p{N}’'-]+[.,!?;:”]?|\s+|.[，。！？；：、…”’」』）]*/gu) || [];
    for (const word of words) {
      for (const part of measure(word) > width ? Array.from(word) : [word]) {
        if (line && measure(line + part) > width) {
          output.push(line.trimEnd());
          line = "";
        }
        line += line ? part : part.trimStart();
      }
    }
    output.push(line.trimEnd());
  }
  return output;
}

export type DrawnTextLine = {
  page: number;
  language: CopyLanguage | "title";
  text: string;
  font: string;
  color: string;
  align: CanvasTextAlign;
  anchorX: number;
  left: number;
  centerY: number;
  width: number;
  height: number;
  lightText: boolean;
  weight: number;
};

type Paragraph = { value: string; px: number; color: string; face: string; weight?: number; language?: CopyLanguage };
type BlockOptions = {
  leading?: number;
  gap?: number;
  shadow?: boolean;
  record?: { page: number; lines: DrawnTextLine[] };
};
function block(c: Pen, bounds: Box, paragraphs: Paragraph[], centered = false, options: BlockOptions = {}) {
  for (let step = 20; step >= 10; step--) {
    const parts = paragraphs.filter(p => p.value.trim()).map(p => {
      const size = Math.round(p.px * step / 20);
      const font = (p.weight || 400) + " " + size + "px " + p.face;
      c.font = font;
      const lines = editionLines(p.value, bounds.w, t => c.measureText(t).width);
      return { ...p, font, lines, leading: size * (options.leading ?? 1.56) };
    });
    const bilingual = parts.some(p => p.language === "zh") && parts.some(p => p.language === "en");
    const gap = (index:number) => index === 0 ? 0 : bilingual && parts[index].language === "en"
      ? 8 : (options.gap ?? 28);
    const total = parts.reduce((h,p,i) => h+p.lines.length*p.leading+gap(i),0);
    if (total > bounds.h) continue;
    c.textAlign = centered ? "center" : "left";
    c.textBaseline = "middle";
    let top = bounds.y + (bounds.h - total) * .5;
    for (const [index,part] of parts.entries()) {
      top += gap(index);
      c.save();
      c.font = part.font;
      c.fillStyle = part.color;
      const drawPart = () => {
        let y = top;
        for (const line of part.lines) {
          c.fillText(line, bounds.x + (centered ? bounds.w / 2 : 0), y + part.leading / 2);
          y += part.leading;
        }
      };
      if (options.shadow) {
        const light = textOnDark(part.color);
        c.shadowColor = light ? "rgba(12, 18, 28, 0.42)" : "rgba(255, 250, 240, 0.65)";
        c.shadowBlur = 14;
        c.shadowOffsetY = 2;
        drawPart();
        c.shadowColor = light ? "rgba(12, 18, 28, 0.56)" : "rgba(255, 250, 240, 0.85)";
        c.shadowBlur = 4;
        c.shadowOffsetY = 1;
        drawPart();
      } else {
        drawPart();
      }
      if (options.record) {
        let y = top;
        const anchorX = bounds.x + (centered ? bounds.w / 2 : 0);
        for (const line of part.lines) {
          const measured = c.measureText(line).width;
          const left = centered ? anchorX - measured / 2 : anchorX;
          options.record.lines.push({
            page: options.record.page,
            language: part.language ?? "title",
            text: line,
            font: part.font,
            color: part.color,
            align: centered ? "center" : "left",
            anchorX,
            left,
            centerY: y + part.leading / 2,
            width: measured,
            height: part.leading,
            lightText: textOnDark(part.color),
            weight: Math.max(1, line.replace(/\s+/g, "").length),
          });
          y += part.leading;
        }
      }
      c.restore();
      top += part.lines.length * part.leading;
    }
    return true;
  }
  return false;
}

// Center the original pixels without clipping faces or props at the corners.
// Use the same geometry for the workbench, the reader and printed openings.
export function fitIllustration(box: Box, pixelWidth: number, pixelHeight: number): Box {
  const scale = Math.min(box.w / pixelWidth, box.h / pixelHeight);
  const w = scale * pixelWidth, h = scale * pixelHeight;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function framedPhoto(c: Pen, image: HTMLImageElement, box: Box, focusY = 50) {
  // A non-centered crop is an explicit choice made in the layout editor.
  if (focusY !== 50) return photo(c, image, box, "plain", focusY);
  const { x, y, w, h } = fitIllustration(box, image.naturalWidth, image.naturalHeight);
  c.drawImage(image, x, y, w, h);
}

function photo(c: Pen, image: HTMLImageElement, box: Box, mask: "plain" | "arch" | "round" | "circle" = "plain", focusY = 50) {
  const { x, y, w, h } = box;
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const width = scale * image.naturalWidth, height = scale * image.naturalHeight;
  c.save();
  c.beginPath();
  if (mask === "arch") {
    c.moveTo(x, y+h);
    c.arc(x+w/2, y+w/2, w/2, Math.PI, 2*Math.PI);
    c.lineTo(x+w, y+h);
    c.closePath();
  } else if (mask === "circle") {
    c.arc(x+w/2, y+h/2, Math.min(w, h)/2, 0, Math.PI*2);
  } else if (mask === "round") roundedRect(c, x, y, w, h, 36);
  else c.rect(x,y,w,h);
  c.clip();
  c.drawImage(image, x + (w-width)/2, y + (h-height)*focusY/100, width, height);
  c.restore();
}

export type CaptionBox = Box & { page: number; language: CopyLanguage | "pair"; pageWidth: number };
type Artwork = HTMLImageElement | undefined;
type Caption = Paragraph & { language: CopyLanguage; point?: CaptionPoint; width: number; autoSize: boolean };

function copyFor(book: Album, n: number): Caption[] {
  const page = book.pages[n-1];
  const settings = book.edition.captions[n-1];
  // Each draggable language has one anchor. Keep its manual line breaks
  // inside that box and let editionLines lay out the lines vertically.
  const oneBoxPerLanguage = isOverprint(book.edition.layouts[n-1]) &&
    (settings.separate || !page.zhText.trim() || !page.enText.trim());
  const groups = oneBoxPerLanguage ? [{zh:page.zhText,en:page.enText}] : bilingualPairs(page.zhText,page.enText);
  return groups.flatMap(row => (["zh","en"] as const).flatMap(language => {
    const value = row[language].trim();
    if (!value) return [];
    const style = captionStyle(book.edition,n,language,!!page.zhText);
    const face = fontOptions[style.font];
    return [{ language, value, face:face.family, weight:language === "zh" ? face.weight : 400,
      px:style.size, color:style.color, point:style.point, width:style.width,
      autoSize: settings[language].size === undefined }];
  }));
}

function textOnDark(color: string) {
  const v = parseInt(color.slice(1),16);
  return (v>>16)*.299 + ((v>>8)&255)*.587 + (v&255)*.114 > 145;
}

export function constrainCaption(center: CaptionPoint, box: Pick<Box,"w"|"h">, pageWidth: number) {
  const edge = (v:number, size:number, total:number) => {
    const padding = Math.min(.5,(size/2+36)/total);
    return Math.min(1-padding,Math.max(padding,v));
  };
  return {x:edge(center.x,box.w,pageWidth),y:edge(center.y,box.h,H)};
}

function shadeCaption(c: Pen, area: Box, light: boolean, note: boolean, paper: string) {
  if (!note) return;
  const { x,y,w,h } = area;
  c.save();
  c.shadowColor = "#30211626";
  c.shadowBlur = 16;
  c.shadowOffsetY = 4;
  c.fillStyle = light ? "#192331e0" : paper + "eb";
  roundedRect(c,x-24,y-12,w+48,h+24,18);
  c.fill();
  c.restore();
}

// Independent captions are drawn in two blocks. Slice their recorded lines at
// the same pair boundaries as narration without changing any printed line breaks.
function orderCaptionSweep(c: Pen, lines: DrawnTextLine[], zh: string, en: string) {
  const pairs = bilingualPairs(zh, en);
  if (pairs.length < 2) return lines;
  const ordered = pairs.map(() => [] as DrawnTextLine[]);
  c.save();
  for (const lang of ["zh", "en"] as const) {
    let pair = 0, used = 0;
    const lengths = pairs.map(row => row[lang].replace(/\s/g, "").length);
    for (const line of lines) {
      if (line.language !== lang) continue;
      c.font = line.font;
      let start = 0;
      for (let i = 0; i < line.text.length; i++) {
        if (/\s/.test(line.text[i])) continue;
        used++;
        if (used < lengths[pair] && i < line.text.length - 1) continue;
        const text = line.text.slice(start, i + 1);
        const left = line.left + c.measureText(line.text.slice(0, start)).width;
        ordered[pair].push({ ...line, text, left, anchorX: left, align: "left",
          width: c.measureText(text).width, weight: text.replace(/\s/g, "").length });
        start = i + 1;
        if (used >= lengths[pair] && pair + 1 < lengths.length) {
          pair++;
          used = 0;
          while (/\s/.test(line.text[start] ?? "")) start++;
        }
      }
    }
  }
  c.restore();
  return ordered.flat();
}

// Measure and paint the same lines that the interactive handles enclose.
// A point is local to its leaf even when a second illustration shares a spread.
function overprint(c: Pen, book: Album, n: number, copy: Caption[], boxes: CaptionBox[], textLines?: DrawnTextLine[]) {
  const {edition} = book, i = n-1, width = c.canvas.width;
  const grid = edition.positions[i];
  const column = grid % 3;
  const row = Math.floor(grid / 3);
  const note = edition.layouts[i] === "note";
  const settings = edition.captions[i];
  const linked = !settings.separate && copy.some(p => p.language === "zh") && copy.some(p => p.language === "en");
  const parts = copy.map((item,index) => {
    const measure = (s:string) => c.measureText(s).width;
    const limit = width*item.width/100;
    const type = (size:number) => (item.weight ?? 400) + " " + size + "px " + item.face;
    c.font = type(item.px);
    const natural = measure(item.value);
    // Short pairs each occupy one line where possible. Never shrink a
    // manually chosen size or split a long English word across two pairs.
    const size = linked && item.autoSize && natural > limit && natural <= limit*1.36
      ? Math.floor(item.px * limit/natural) : item.px;
    const font = type(size);
    c.font = font;
    const lines = editionLines(item.value,limit,measure);
    const leading = size * 1.34;
    const w = Math.ceil(Math.max(...lines.map(measure)))+4;
    const h = Math.ceil(lines.length*leading);
    const gap = !index ? 0 : linked ? (item.language === "en" ? 8 : 22) : note ? 35 : 16;
    return {...item,font,lines,leading,w,h,gap};
  });
  const total = parts.reduce((h,p) => h+p.h+p.gap,0);
  const margin = width === W ? 90 : 60;
  const baseY = margin + (H-2*margin-total)*row/2;
  function position(w:number,h:number,top:number,point?:CaptionPoint) {
    const anchor = point ?? {x:(w/2+margin+(width-2*margin-w)*column/2)/width,y:(top+h/2)/H};
    const center = constrainCaption(anchor,{w,h},width);
    return {x:center.x*width-w/2,y:center.y*H-h/2,w,h};
  }
  const outer = position(Math.max(1,...parts.map(p=>p.w)),total,baseY,settings.pairedPoint);
  if (linked) boxes.push({ ...outer, page:n,language:"pair",pageWidth:width });
  let y = linked ? outer.y : baseY;
  const placed = parts.map(part => {
    y += part.gap;
    const area = linked ? {x:outer.x+(column === 1 ? (outer.w-part.w)/2 : 0),y,w:part.w,h:part.h}
      : position(part.w,part.h,y,part.point);
    if (!linked) boxes.push({ ...area,page:n,language:part.language,pageWidth:width });
    y += part.h;
    return {...part,...area};
  });
  const recorded: DrawnTextLine[] = [];
  const sharedShade = linked && placed.every(part => textOnDark(part.color) === textOnDark(placed[0].color));
  if (sharedShade) shadeCaption(c,outer,textOnDark(placed[0].color),note,paperThemes[edition.theme].paper);
  else for (const part of placed) {
    shadeCaption(c,part,textOnDark(part.color),note,paperThemes[edition.theme].paper);
  }
  for (const part of placed) {
    c.save();
    c.textBaseline="middle";
    c.textAlign=column === 1 ? "center" : "left";
    c.font = part.font;
    c.fillStyle = part.color;
    const drawLines = () => part.lines.forEach((line,index) =>
      c.fillText(line,part.x+(column === 1 ? part.w/2 : 0),part.y+(index+.5)*part.leading));
    if (!note || (linked && !sharedShade)) {
      const light = textOnDark(part.color);
      // Soft ambient lift + crisp tight shadow keeps text legible on art without a dark background blob.
      c.shadowColor = light ? "rgba(12, 18, 28, 0.42)" : "rgba(255, 250, 240, 0.65)";
      c.shadowBlur = 12;
      c.shadowOffsetY = 2;
      drawLines();
      c.shadowColor = light ? "rgba(12, 18, 28, 0.52)" : "rgba(255, 250, 240, 0.85)";
      c.shadowBlur = 3;
      c.shadowOffsetY = 1;
      drawLines();
    } else {
      drawLines();
    }
    if (textLines) {
      const anchorX = part.x + (column === 1 ? part.w / 2 : 0);
      part.lines.forEach((line, index) => {
        const measured = c.measureText(line).width;
        const left = column === 1 ? anchorX - measured / 2 : anchorX;
        recorded.push({
          page: n,
          language: part.language,
          text: line,
          font: part.font,
          color: part.color,
          align: column === 1 ? "center" : "left",
          anchorX,
          left,
          centerY: part.y + (index + 0.5) * part.leading,
          width: measured,
          height: part.leading,
          lightText: textOnDark(part.color),
          weight: Math.max(1, line.replace(/\s+/g, "").length),
        });
      });
    }
    c.restore();
  }
  if (textLines) {
    const { zhText, enText } = book.pages[i];
    textLines.push(...(settings.separate && zhText.trim() && enText.trim()
      ? orderCaptionSweep(c, recorded, zhText, enText) : recorded));
  }
  return placed.every(part => part.h <= H-72 && part.w <= width-72) &&
    (total <= H-72 || (!linked && placed.some(part => !!part.point)));
}

function gutter(c: Pen) {
  const gradient = c.createLinearGradient(875,0,925,0);
  gradient.addColorStop(0,"#291a1200");
  gradient.addColorStop(.5,"#291a1225");
  gradient.addColorStop(1,"#291a1200");
  c.fillStyle=gradient;
  c.fillRect(875,0,50,H);
}

function illustratedPage(c: Pen, image: Artwork, book: Album, n: number, copy: Caption[], boxes: CaptionBox[], textLines?: DrawnTextLine[]) {
  const {edition} = book, i = n-1;
  const width = c.canvas.width, single = width === W/2;
  const theme = paperThemes[edition.theme];
  const layout = edition.layouts[i];
  const over = isOverprint(layout);
  const top = layout === "top";
  const band = single ? 384 : 337;
  const art = {x:0,y:top ? band : 0,w:width,h:over ? H : H-band};
  c.fillStyle = layout === "night" ? "#192a44" : theme.paper;
  c.fillRect(0,0,width,H);
  if (image) {
    if (layout === "arch") framedPhoto(c,image,{x:170,y:26,w:560,h:565},edition.focusY[i]);
    else if (layout === "gallery") {
      c.save();
      c.shadowColor = "#71513830"; c.shadowBlur = 20; c.fillStyle = "#ffffff";
      c.fillRect(92,49,716,544);
      c.restore();
      framedPhoto(c,image,{x:111,y:80,w:678,h:483},edition.focusY[i]);
      c.fillStyle = "#dbc6a6cf";
      c.fillRect(365,32,170,46);
    } else if (layout === "night") framedPhoto(c,image,{x:42,y:35,w:816,h:555},edition.focusY[i]);
    else if (over) photo(c,image,art,"plain",edition.focusY[i]);
    else framedPhoto(c,image,{ ...art, y: art.y + (top ? 36 : 0), h: art.h - 36 },edition.focusY[i]);
  } else {
    c.fillStyle = theme.lining;
    c.fillRect(art.x,art.y,art.w,art.h);
    star(c,width/2,art.y + art.h/2,35,theme.gold);
  }
  if (!single) gutter(c);
  if (over) return overprint(c,book,n,copy,boxes,textLines);
  const boundary = top ? band : H-band;
  const gold = layout === "night" ? "#edc685" : theme.gold;
  c.fillStyle = layout === "night" ? "#192a44" : theme.paper;
  c.beginPath();
  c.arc(width/2,boundary,34,0,Math.PI*2);
  c.fill();
  star(c,width/2,boundary,17,gold);
  const inset = single ? 61 : 175;
  return block(c,{x:inset,y:(top ? 0 : boundary)+38,w:width-2*inset,h:band-76},copy,true,
    {gap:17,leading:1.39, ...(textLines ? { record: { page: n, lines: textLines } } : {})});
}

// Shared by the printed spread and the live illustration above its still frame.
export function spreadArtFrame(layout: Album["edition"]["layouts"][number] | "cover") {
  switch (layout) {
    case "cover": return { x:230, y:288, w:472, h:520 };
    case "arch": return { x:70, y:125, w:760, h:800 };
    case "gallery": return { x:82, y:128, w:736, h:736 };
    case "night": return { x:940, y:56, w:802, h:888 };
    default: return { x:layout === "right" ? 900 : 0, y:0, w:900, h:H };
  }
}

export async function drawAlbumPage(
  canvas: HTMLCanvasElement, book: Album, n: number, en: boolean, previewImage?: HTMLImageElement, boxes: CaptionBox[] = [], textLines?: DrawnTextLine[],
) {
  const { edition, pages, coverTitle } = book;
  const theme = paperThemes[edition.theme];
  const src = getAlbumImage(book, n);
  const face = edition.fonts[n];
  const font = fontOptions[face];
  const board = n === 0 || n > pages.length;
  const single = edition.spans[n-1] === 1;
  const fonts = board ? [face] : (["zh","en"] as const)
    .filter(lang => lang === "zh" ? pages[n-1].zhText : pages[n-1].enText)
    .map(lang => captionStyle(edition,n,lang).font);
  await Promise.all([...new Set(fonts)].map(key => loadEditionFont(key,en)));
  const temporary = src && !previewImage ? await createImage(src) : undefined;
  const image = previewImage ?? temporary;
  canvas.width = board || single ? W/2 : W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  const rect = (color: string, x = 0, y = 0, w = canvas.width, h = H) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  const border = (color: string, pad: number) => {
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.strokeRect(pad,pad,canvas.width-pad*2,H-pad*2);
  };
  const label = (value: string, x: number, y: number, color: string, size = 25) => {
    c.fillStyle = color;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "500 " + size + "px " + serif;
    c.fillText(value, x, y);
  };
  try {
    if (n === 0 || n > pages.length) {
      const front = n === 0;
      const center = front ? 466 : 434;
      const drawSpine = (subtle = false) => {
        const spine = c.createLinearGradient(front ? 0 : 900, 0, front ? 68 : 832, 0);
        spine.addColorStop(0, subtle ? "#00000024" : "#00000050");
        spine.addColorStop(.18, subtle ? "#ffffff24" : "#ffffff2b");
        spine.addColorStop(.47, "#00000008");
        spine.addColorStop(.65, subtle ? "#00000022" : "#00000042");
        spine.addColorStop(.74, subtle ? "#ffffff18" : "#ffffff20");
        spine.addColorStop(1, "#ffffff00");
        c.fillStyle = spine;
        c.fillRect(front ? 0 : 832, 0, 68, H);
      };
      const drawGoldFrame = () => {
        c.save();
        c.translate(front ? 32 : 0, 0);
        c.scale(868/900,1);
        border("#e9ca92",29);
        border("#e9ca9260",39);
        c.restore();
      };
      if (front) {
        const style = edition.coverLayout;
        const titleWeight = font.web ? 400 : 700;
        const bylineFace = face === "serif" ? sans : font.family;
        const titleRecord = textLines ? { record: { page: 0, lines: textLines } } : {};
        if (style === "full") {
          if (image) photo(c,image,{x:0,y:0,w:900,h:H},"plain",50);
          else {
            rect(theme.lining);
            label(en ? "Waiting for cover art" : "等待封面插图",center,520,theme.ink,32);
          }
          const topFade = c.createLinearGradient(0,0,0,260);
          topFade.addColorStop(0,"rgba(14, 18, 28, 0.24)");
          topFade.addColorStop(1,"rgba(14, 18, 28, 0)");
          c.fillStyle = topFade;
          c.fillRect(0,0,900,260);
          if (edition.byline) {
            const bottomFade = c.createLinearGradient(0,800,0,H);
            bottomFade.addColorStop(0,"rgba(14, 18, 28, 0)");
            bottomFade.addColorStop(1,"rgba(14, 18, 28, 0.22)");
            c.fillStyle = bottomFade;
            c.fillRect(0,800,900,200);
          }
          drawSpine(true);
          const fits = block(c,{x:center-360,y:66,w:720,h:174},[
            { value: coverTitle, px: 76, color: "#fffdf7", face: font.family, weight: titleWeight },
          ],true,{ shadow: true, ...titleRecord });
          const byline = block(c,{x:center-340,y:862,w:680,h:96},[
            { value: edition.byline, px: 34, color: "#fff8e8", face: bylineFace },
          ],true,{ shadow: true });
          return fits && byline;
        }
        if (style === "band") {
          if (image) photo(c,image,{x:0,y:0,w:900,h:H},"plain",35);
          else {
            rect(theme.lining);
            label(en ? "Waiting for cover art" : "等待封面插图",center,360,theme.ink,32);
          }
          c.save();
          c.shadowColor = "rgba(28, 20, 14, 0.20)";
          c.shadowBlur = 26;
          c.shadowOffsetY = -4;
          c.fillStyle = theme.paper + "f5";
          c.fillRect(0,694,900,236);
          c.restore();
          c.strokeStyle = theme.gold + "99";
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(0,706); c.lineTo(900,706);
          c.moveTo(0,918); c.lineTo(900,918);
          c.stroke();
          drawSpine(true);
          const fits = block(c,{x:center-355,y:720,w:710,h:122},[
            { value: coverTitle, px: 64, color: theme.ink, face: font.family, weight: titleWeight },
          ],true,titleRecord);
          if (!edition.byline) ornament(c, center, 876, theme.gold);
          const byline = block(c,{x:center-340,y:844,w:680,h:62},[
            { value: edition.byline, px: 30, color: theme.gold, face: bylineFace },
          ],true);
          return fits && byline;
        }
        if (style === "frame") {
          rect(theme.paper);
          drawSpine(true);
          const fits = block(c,{x:center-350,y:68,w:700,h:158},[
            { value: coverTitle, px: 68, color: theme.ink, face: font.family, weight: titleWeight },
          ],true,titleRecord);
          c.save();
          c.shadowColor = "rgba(64, 46, 28, 0.16)";
          c.shadowBlur = 28;
          c.shadowOffsetY = 12;
          c.fillStyle = "#ffffff";
          roundedRect(c,center-334,248,668,574,24);
          c.fill();
          c.restore();
          if (image) photo(c,image,{x:center-318,y:264,w:636,h:542},"round",50);
          else {
            rect(theme.lining,center-318,264,636,542);
            label(en ? "Waiting for cover art" : "等待封面插图",center,535,theme.ink,32);
          }
          if (!edition.byline) ornament(c, center, 898, theme.gold);
          const byline = block(c,{x:center-339,y:846,w:678,h:104},[
            { value: edition.byline, px: 32, color: theme.gold, face: bylineFace },
          ],true);
          return fits && byline;
        }
        if (style === "circle") {
          rect(theme.ink);
          drawSpine(false);
          drawGoldFrame();
          if (image) photo(c,image,{x:center-252,y:284,w:504,h:504},"circle",50);
          else {
            c.save();
            c.fillStyle = "#ffffff16";
            c.beginPath();
            c.arc(center,536,252,0,Math.PI*2);
            c.fill();
            c.restore();
            label(en ? "Waiting for cover art" : "等待封面插图",center,536,theme.paper,32);
          }
          c.save();
          c.strokeStyle = "#e9ca92";
          c.lineWidth = 3;
          c.beginPath();
          c.arc(center,536,262,0,Math.PI*2);
          c.stroke();
          c.strokeStyle = "#e9ca9266";
          c.lineWidth = 1.5;
          c.beginPath();
          c.arc(center,536,272,0,Math.PI*2);
          c.stroke();
          c.restore();
          star(c, center, 94, 18, "#ebcc8f");
          star(c, center-294, 536, 15, "#ebcc8f");
          star(c, center+294, 536, 15, "#ebcc8f");
          const fits = block(c,{x:center-350,y:118,w:700,h:146},[
            { value: coverTitle, px: 72, color: theme.paper, face: font.family, weight: titleWeight },
          ],true,titleRecord);
          if (!edition.byline) ornament(c, center, 886,"#ebcc8f");
          const byline = block(c,{x:center-339,y:826,w:678,h:126},[
            { value: edition.byline, px: 34, color: "#ffedc8", face: bylineFace },
          ],true);
          return fits && byline;
        }
        // Default "arch": classic cloth cover with a gold frame.
        rect(theme.ink);
        drawSpine(false);
        drawGoldFrame();
        if (image) framedPhoto(c,image,spreadArtFrame("cover"));
        else {
          rect("#ffffff16",center-270,288,540,520);
          label(en ? "Waiting for cover art" : "等待封面插图",center,565,theme.paper,32);
        }
        star(c, center, 100, 20, "#ebcc8f");
        star(c, center-269, 345, 22, "#ebcc8f");
        star(c, center+259, 358, 15, "#ebcc8f");
        const fits = block(c,{x:center-350,y:125,w:700,h:154},[
          { value: coverTitle, px: 74, color: theme.paper, face: font.family, weight: titleWeight },
        ],true,titleRecord);
        if (!edition.byline) ornament(c, center, 886,"#ebcc8f");
        const byline = block(c,{x:center-339,y:825,w:678,h:129},[
          { value: edition.byline, px: 34, color: "#ffedc8", face: bylineFace },
        ],true);
        return fits && byline;
      }
      rect(theme.ink);
      drawSpine(false);
      drawGoldFrame();
      ornament(c,center,190,"#ebcc8f");
      const fits = block(c,{x:center-326,y:239,w:652,h:527},[
        {value:edition.dedication || (en ? "The end" : "故事讲完了，抱抱你。"),px:40,color:theme.paper,face:font.family},
      ],true);
      ornament(c,center,823,"#ebcc8f");
      return fits;
    }
    const layout = edition.layouts[n-1];
    const copy = copyFor(book,n);
    if (single || isPanorama(layout)) return illustratedPage(c,image,book,n,copy,boxes,textLines);
    const night = layout === "night", gallery = layout === "gallery", arch = layout === "arch";
    const reverse = layout === "right" || night;
    const paper = night ? "#192a44" : theme.paper;
    const ink = night ? "#fff7e6" : theme.ink;
    const gold = night ? "#edc685" : theme.gold;
    const x = reverse ? 900 : 0;
    const mid = reverse ? 450 : 1350;
    rect(paper);
    if (image) {
      if (arch) {
        rect(theme.lining, x,0,900,H);
        // The arch frames the picture instead of masking its top corners.
        c.fillStyle = theme.paper;
        c.beginPath();
        c.arc(x+450,445,400,Math.PI,2*Math.PI);
        c.lineTo(x+850,935);
        c.lineTo(x+50,935);
        c.fill();
        framedPhoto(c,image,spreadArtFrame(layout),edition.focusY[n-1]);
        star(c,x+106,78,30,theme.gold);
        star(c,x+783,90,20,theme.gold);
      } else if (gallery) {
        c.fillStyle = "#fffefb";
        c.shadowColor = "#66462a33";
        c.shadowBlur = 32;
        c.shadowOffsetY = 16;
        c.fillRect(x+56,88,788,824);
        c.shadowColor = "transparent";
        framedPhoto(c,image,spreadArtFrame(layout),edition.focusY[n-1]);
        rect("#dac4a6a8", x+351,62,198,60);
      } else if (night) {
        framedPhoto(c,image,spreadArtFrame(layout),edition.focusY[n-1]);
        for (const [a,b,r] of [[140,156,16],[230,224,8],[740,102,13],[760,810,19],[80,702,8],[633,877,10]]) star(c,a,b,r,gold);
      } else framedPhoto(c,image,spreadArtFrame(layout),edition.focusY[n-1]);
    } else {
      rect(theme.lining,x,0,900,H);
      star(c,x+450,455,62,theme.gold);
      label(en ? "Illustration in progress" : "等待插图",x+450,575,theme.ink,34);
    }
    const gutter = c.createLinearGradient(856,0,944,0);
    gutter.addColorStop(0,"#3b241200");
    gutter.addColorStop(.46,"#301a0e1c");
    gutter.addColorStop(.5,"#291a1236");
    gutter.addColorStop(.56,"#301a0e18");
    gutter.addColorStop(1,"#3b241200");
    c.fillStyle = gutter;
    c.fillRect(856,0,88,H);
    ornament(c,mid,156,gold);
    const fits = block(c,{x:mid-334,y:216,w:668,h:572},copy,arch || night,
      textLines ? { record: { page: n, lines: textLines } } : {});
    label("—   " + String(n).padStart(2,"0") + "   —",mid,890,gold,29);
    return fits;
  } finally { temporary?.cleanupObjectUrl?.(); }
}

function overlappingPage(boxes: CaptionBox[]) {
  return boxes.find((a,i) => boxes.slice(i+1).some(b => a.page === b.page &&
    Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1 &&
    Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1))?.page;
}

export function overlaps(boxes: CaptionBox[]) {
  return overlappingPage(boxes) !== undefined;
}

// Decorative companion leaf shown opposite a lone single page so an open book
// always stays full spread width in 3D turning, video and printable PDF.
function drawCompanionLeaf(c: Pen, book: Album, pageNumber: number) {
  const { edition, coverTitle } = book;
  const theme = paperThemes[edition.theme];
  const night = edition.layouts[pageNumber - 1] === "night";
  const paper = night ? "#192a44" : theme.paper;
  const lining = night ? "#1f3352" : theme.lining;
  const gold = night ? "#edc685" : theme.gold;
  const muted = night ? "#d7e0f099" : theme.ink + "66";
  const w = W / 2;

  c.save();
  c.fillStyle = paper;
  c.fillRect(0, 0, w, H);
  // Subtle inner tint mat.
  c.fillStyle = lining + (night ? "55" : "58");
  roundedRect(c, 58, 58, w - 116, H - 116, 18);
  c.fill();
  c.strokeStyle = gold + "4a";
  c.lineWidth = 1.5;
  roundedRect(c, 74, 74, w - 148, H - 148, 12);
  c.stroke();

  // Quiet center star ornament & subtle book title running mark.
  ornament(c, w / 2, H / 2 - 22, gold + "c4");
  if (coverTitle.trim()) {
    const face = fontOptions[edition.fonts[0]];
    block(c, { x: 140, y: H / 2 + 24, w: w - 280, h: 110 }, [
      { value: coverTitle.trim(), px: 28, color: muted, face: face.family, weight: 400 },
    ], true);
  }
  c.restore();
}

// The proof, reading view and PDF all use this same imposition and geometry.
export async function drawOpening(
  canvas: HTMLCanvasElement, book: Album, pages: number[], en: boolean, images: Artwork[] = [],
) {
  const boxes: CaptionBox[] = [];
  const textLines: DrawnTextLine[] = [];
  const pair = pages.length === 2;
  const loneSingle =
    !pair &&
    pages.length === 1 &&
    pages[0] >= 1 &&
    pages[0] <= book.pages.length &&
    book.edition.spans[pages[0] - 1] === 1;
  let overflow: number | undefined;

  if (loneSingle) {
    const n = pages[0];
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    drawCompanionLeaf(ctx, book, n);
    const sheet = document.createElement("canvas");
    const leafLines: DrawnTextLine[] = [];
    if (!await drawAlbumPage(sheet, book, n, en, images[0], boxes, leafLines)) overflow = n;
    const offsetX = W / 2;
    ctx.drawImage(sheet, offsetX, 0);
    for (const line of leafLines) {
      textLines.push({ ...line, anchorX: line.anchorX + offsetX, left: line.left + offsetX });
    }
    gutter(ctx);
    return { boxes, textLines, overflow };
  }

  if (pair) { canvas.width = W; canvas.height = H; }
  for (const [index,n] of pages.entries()) {
    const sheet = pair ? document.createElement("canvas") : canvas;
    const leafLines: DrawnTextLine[] = [];
    if (!await drawAlbumPage(sheet,book,n,en,images[index],boxes,leafLines)) overflow ??= n;
    if (pair) {
      canvas.getContext("2d")!.drawImage(sheet,index*W/2,0);
      const offsetX = index * (W / 2);
      for (const line of leafLines) {
        textLines.push({ ...line, anchorX: line.anchorX + offsetX, left: line.left + offsetX });
      }
    } else {
      textLines.push(...leafLines);
    }
  }
  if (pair) gutter(canvas.getContext("2d")!);
  return { boxes, textLines, overflow };
}

// Paint a smooth left-to-right karaoke reading highlight over recorded text lines.
export function drawReadingSweep(
  c: Pen,
  lines: DrawnTextLine[],
  page: number,
  progress: number,
  mode: "zh" | "en" | "zh-en",
) {
  if (progress <= 0 || lines.length === 0) return;
  const pageLines = lines.filter((line) => line.page === page);
  if (pageLines.length === 0) return;
  const selected =
    page === 0
      ? pageLines.filter((line) => line.language === "title")
      : mode === "zh-en"
        ? pageLines
        : pageLines.filter((line) => line.language === mode);
  const active = selected.length > 0 ? selected : pageLines;
  const totalWeight = active.reduce((sum, line) => sum + line.weight, 0);
  if (totalWeight <= 0) return;
  const cursor = Math.min(1, Math.max(0, progress)) * totalWeight;

  let acc = 0;
  for (const line of active) {
    const start = acc;
    acc += line.weight;
    if (cursor <= start) break;
    const lineProgress = Math.min(1, (cursor - start) / line.weight);
    const sweepW = Math.max(0, line.width * lineProgress);
    if (sweepW <= 0.5) continue;

    if (!line.lightText) {
      // Light paper: sunlit warm honey highlighter sweep + warm rich ink sweep.
      const padX = 8;
      const barH = Math.round(line.height * 0.78);
      const barTop = line.centerY - barH / 2;
      c.save();
      c.globalCompositeOperation = "multiply";
      c.fillStyle = "rgba(252, 214, 118, 0.56)";
      roundedRect(c, line.left - padX, barTop, sweepW + padX * 2, barH, Math.min(12, barH / 2));
      c.fill();
      c.restore();

      c.save();
      c.beginPath();
      c.rect(line.left - 3, line.centerY - line.height * 0.65, sweepW + 6, line.height * 1.3);
      c.clip();
      c.font = line.font;
      c.textAlign = line.align;
      c.textBaseline = "middle";
      c.fillStyle = "#9d3d1b";
      c.fillText(line.text, line.anchorX, line.centerY);
      c.restore();
    } else {
      // Dark/overlay surfaces: warm golden spotlight sweep directly on the letterforms.
      c.save();
      c.beginPath();
      c.rect(line.left - 4, line.centerY - line.height * 0.7, sweepW + 8, line.height * 1.4);
      c.clip();
      c.font = line.font;
      c.textAlign = line.align;
      c.textBaseline = "middle";
      c.fillStyle = "#ffe285";
      c.shadowColor = "rgba(255, 208, 86, 0.55)";
      c.shadowBlur = 12;
      c.shadowOffsetY = 1;
      c.fillText(line.text, line.anchorX, line.centerY);
      c.restore();
    }
  }
}

// Allow invalid drafts in the editor so the author can fix them. Both
// exporters must validate the actual rendered boxes before consuming them.
export async function drawExportOpening(
  canvas: HTMLCanvasElement, book: Album, pages: number[], en: boolean,
) {
  const drawn = await drawOpening(canvas, book, pages, en);
  const n = drawn.overflow;
  if (n !== undefined) {
    const label = n === 0 ? (en ? "Cover" : "封面") : n > book.pages.length ? (en ? "Dedication" : "赠言") : (en ? "Page " + n : "第 " + n + " 页");
    throw new Error(label + (en ? " is too long. Shorten the text or reduce the type size." : "文字太长，请精简内容或调小字号。"));
  }
  const page = overlappingPage(drawn.boxes);
  if (page !== undefined) {
    throw new Error(en ? "Move overlapping text on page " + page + "." : "第 " + page + " 页中英文重叠了，请拖开后再下载。");
  }
  return drawn;
}

export async function renderAlbumPdf(book: Album, en: boolean, progress: (page: number) => void) {
  if (book.pages.length < 1 || book.pages.some(page => !page.imageUrl || page.imageStatus !== "complete")) {
    throw new Error(en ? `Finish all ${book.pages.length} illustrations first.` : `请先完成全部 ${book.pages.length} 页插图。`);
  }
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(book.coverTitle);
  pdf.setAuthor(book.edition.byline || "StoryBloom");
  const canvas = document.createElement("canvas");
  for (const [index,pages] of albumOpenings(book.edition).entries()) {
    progress(index+1);
    await drawExportOpening(canvas, book, pages, en);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/jpeg",.96));
    if (!blob) throw new Error(en ? "Unable to create the page." : "未能完成书页排版。");
    const asset = await pdf.embedJpg(await blob.arrayBuffer());
    const width = 450 * canvas.width / canvas.height;
    pdf.addPage([width,450]).drawImage(asset,{x:0,y:0,width,height:450});
  }
  const bytes = new Uint8Array(await pdf.save());
  return new Blob([bytes], { type: "application/pdf" });
}

export async function downloadAlbum(
  book: Album, en: boolean, progress: (page: number) => void,
  authorize?: (save: () => void) => Promise<void>,
) {
  const blob = await renderAlbumPdf(book, en, progress);
  const save = () => downloadBlob(blob, sanitizeFileName(book.coverTitle) + ".pdf");
  return authorize ? authorize(save) : save();
}

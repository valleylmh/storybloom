import { normalizeSearchText } from "./discovery";
import { HOME_STORY_STARTERS } from "@/lib/home-story-starters";

export type WaitingBook = {
  title: string;
  enTitle: string;
  cover?: string;
  featured: boolean;
  topics: string[];
  keywords: string;
  description: string;
} & ({ href: string; enHref: string; sampleId?: never } | { sampleId: string; href?: never; enHref?: never });

export interface WaitingSeries {
  id: string;
  title: string;
  enTitle: string;
  href?: string;
  enHref?: string;
  books: WaitingBook[];
}

const synonyms = [
  ["自行车", "骑车", "单车", "脚踏车", "车座", "bike", "bicycle", "cycling"],
  ["挖掘机", "挖土机", "挖机", "挖土機", "excavator", "digger"],
  ["消防车", "救火车", "消防员", "firefighter", "fire engine", "fire truck", "firetruck"],
  ["救护车", "急救车", "ambulance"],
  ["公交车", "公共汽车", "巴士", "bus"],
  ["入园", "幼儿园", "幼稚园", "上幼儿园", "preschool", "kindergarten"],
  ["分离", "舍不得妈妈", "舍不得爸爸", "分开就哭", "separation anxiety", "school drop off"],
  ["怕黑", "关灯", "害怕黑暗", "手影", "afraid of the dark", "scared of the dark", "lights went out"],
  ["生气", "气得", "跺脚", "发脾气", "闹脾气", "闹情绪", "angry", "tantrum", "stamped my feet"],
  ["交朋友", "新朋友", "结交朋友", "make friends", "making friends", "new friend"],
  ["恐龙", "dinosaur", "dino"],
  ["西游记", "孙悟空", "美猴王", "齐天大圣", "猴哥", "monkey king"],
  ["想念", "想妈妈", "想爸爸", "想家", "出差", "homesick", "miss my dad", "miss my mum", "miss my mom", "mum was away"],
  ["生日", "许愿", "吹蜡烛", "birthday", "birthday candles"],
  ["妹妹", "二宝", "小妹妹", "sister", "new sibling"],
  ["火车", "列车", "动车", "高铁", "铁路", "train", "railway"],
  ["植物", "种花", "薄荷叶", "plant", "mint leaf"],
  ["猫", "小猫", "猫咪", "cat", "kitten"],
  ["星星", "星空", "露营", "帐篷", "camping", "tent", "stargazing"],
  ["做饭", "包饺子", "和面", "下厨", "面团", "揉面", "烘焙", "cooking", "dumpling", "dough", "baking"],
  ["穿衣", "扣子", "纽扣", "鞋带", "buttoned", "get dressed", "shoelace"],
];

const chineseFiller = /为什么|小朋友|小孩子|第一次|第一天|今天|昨天|明天|孩子|我们|他们|她们|想要|想听|想看|想写|故事|绘本|儿童|生成|一个|一本|关于|一起|帮我|可以|怎么|家里|爸爸|妈妈|喜欢|知道|随便|好看|看到|看见|我在|一直|非常|开始|不敢/g;
const englishFiller = new Set(("an and are as at be by for from had has have he her him his how in into is it me my of on one or our she that the their them they this to us was we what when why with would you your child children kid book story picture write make today dad daddy mom mommy mum mother father son daughter little first day want know like about tell please").split(" "));
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

function searchable(text: string) {
  // English word boundaries keep “car” from matching “scared”. Normalize common plurals on both sides.
  return " " + normalizeSearchText(text).replace(/\b([a-z]{3,})ies\b/g, "$1y")
    .replace(/\bbuses\b/g, "bus").replace(/\b([a-z]+(?:sh|ch|ss|zz|x))es\b/g, "$1")
    .replace(/\b([a-z]{3,}[^su])s\b/g, "$1") + " ";
}

function contains(text: string, term: string) {
  return /[a-z]/.test(term) ? text.includes(` ${term} `) : text.includes(term);
}

function withinOneLetter(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (b.length > a.length) return b.slice(i + 1) === a.slice(i);
  return a.slice(i + 1) === b.slice(i + 1);
}

const subjectAliases = synonyms.map(aliases => ({
  subject: aliases[0], aliases: aliases.map(alias => searchable(alias).trim()),
}));

function subjectsIn(text: string) {
  return subjectAliases.filter(({ aliases }) => aliases.some(alias => contains(text, alias))).map(entry => entry.subject);
}

function ideaTerms(query: string) {
  const terms = new Map<string, number>();
  for (const word of query.replace(chineseFiller, " ").match(/[a-z]+|\p{Script=Han}+/gu) ?? []) {
    if (word.length < 2 || englishFiller.has(word)) continue;
    if (/[a-z]/.test(word)) {
      terms.set(word, 1);
      continue;
    }
    // Character phrases recover compounds the word segmenter splits (e.g. 公交车).
    for (const length of [2, 3]) {
      for (let i = 0; i <= word.length - length; i++) {
        const phrase = word.slice(i, i + length);
        if (!terms.has(phrase)) terms.set(phrase, 0.4);
      }
    }
    for (const part of segmenter?.segment(word) ?? []) {
      if (part.isWordLike && part.segment.length >= 2) terms.set(part.segment, 1);
    }
  }
  for (const subject of subjectsIn(query)) terms.set(subject, 3);
  // Count a recognized concept once instead of rewarding every overlapping fragment of it.
  for (const [word, weight] of terms) {
    if (!/\p{Script=Han}/u.test(word)) continue;
    for (const [longer, otherWeight] of terms) {
      if (otherWeight >= weight && longer.length > word.length && longer.includes(word)) {
        terms.delete(word);
        break;
      }
    }
  }
  return terms;
}

export function buildWaitingSearchIndex(series: WaitingSeries[]) {
  return series.flatMap(collection => collection.books.map((book, order) => {
    const titleText = searchable(book.title + " " + book.enTitle);
    const keywords = searchable(book.keywords);
    return {
      book, series: collection, order, titleText,
      titles: [searchable(book.title).trim(), searchable(book.enTitle).trim()],
      englishTitleWords: searchable(book.enTitle).trim().split(" "),
      keywords: keywords + subjectsIn(titleText + keywords).join(" "),
      description: searchable(book.description),
      seriesText: searchable(collection.title + " " + collection.enTitle),
    };
  }));
}

export function recommendWaitingBooks(
  index: ReturnType<typeof buildWaitingSearchIndex>,
  idea: string,
  selectedSeries = "",
  limit = 4,
) {
  const query = searchable(idea.slice(0, 100));
  const starter = HOME_STORY_STARTERS.find(item => item.zh.idea === idea.trim() || item.en.idea === idea.trim());
  const terms = ideaTerms(starter ? searchable(starter.zh.label + " " + starter.zh.hint + " " + starter.en.label) : query);
  if (starter) {
    for (const subject of subjectsIn(searchable(starter.zh.label + " " + starter.en.label))) terms.set(subject, 6);
  }
  const scored = index.map(entry => ({
    ...entry,
    exactTitle: entry.titles.some(t => t.length >= 2 && contains(query, t)),
    subjectWeight: 0,
    score: 0,
  }));
  const hasSubject = [...terms.values()].some(weight => weight >= 3);
  for (const [term, importance] of terms) {
    const matches: Array<{ index: number; weight: number }> = [];
    scored.forEach((entry, i) => {
      const weight = contains(entry.titleText, term) ? 8
        : contains(entry.keywords, term) ? 5
        : contains(entry.seriesText, term) ? 3
        : contains(entry.description, term) ? 1 : 0;
      if (weight) matches.push({ index: i, weight });
    });
    // Try one spelling edit only for an English word with no literal hits anywhere.
    if (!matches.length && /^[a-z]{6,}$/.test(term)) {
      scored.forEach((entry, i) => {
        if (entry.englishTitleWords.some(word => withinOneLetter(word, term))) matches.push({ index: i, weight: 3 });
      });
    }
    // A term shared by much of the catalog tells us little about this particular idea.
    if (!matches.length || matches.length > Math.max(3, index.length * 0.45)) continue;
    const rarity = Math.log(1 + index.length / matches.length);
    for (const match of matches) {
      const entry = scored[match.index];
      entry.score += match.weight * rarity * importance;
      if (importance >= 3) entry.subjectWeight = Math.max(entry.subjectWeight, match.weight);
    }
  }

  const candidates = scored.filter(entry => !selectedSeries || entry.series.id === selectedSeries);
  const subjectMinimum = hasSubject ? (candidates.some(entry => entry.subjectWeight >= 3) ? 3 : 1) : 0;
  const relevant = candidates.filter(entry => entry.exactTitle || entry.subjectWeight >= subjectMinimum);
  const threshold = Math.max(7, ...relevant.map(entry => entry.score * 0.15));
  const ranked = relevant.filter(entry => entry.exactTitle || entry.score >= threshold)
    .sort((a, b) => Number(b.exactTitle) - Number(a.exactTitle) || b.score - a.score ||
      Number(b.book.featured) - Number(a.book.featured));
  const matches = new Set(ranked);
  const lead = ranked[0];
  const related = (entry: typeof lead) => !lead ? 0 :
    Number(entry.series.id === lead.series.id) + entry.book.topics.filter(id => lead.book.topics.includes(id)).length;
  // Interleave series on equal footing when filling unused slots with published picks.
  const defaults = candidates.filter(entry => !matches.has(entry))
    .sort((a, b) => related(b) - related(a) || Number(b.book.featured) - Number(a.book.featured) || a.order - b.order);
  return [...ranked, ...defaults].slice(0, limit).map(entry => ({
    book: entry.book, series: entry.series, matched: matches.has(entry),
  }));
}

import type { SiteLocale } from "@/lib/seo";
import type { LibraryBook } from "@/types/library";

interface BookReadingCopy {
  title: string;
  heading: string;
  introduction: string;
  pinyin?: string[];
}

// Reviewed introductions for books with search impressions but no clicks.
// Keep the promised content visible on the reading page as well as in metadata.
const READING_COPY: Record<string, Partial<Record<SiteLocale, BookReadingCopy>>> = {
  "tangshi/min-nong-qi-er": {
    en: {
      title: "Min Nong: Hoeing the Fields at Noon – Pinyin & English | StoryBloom",
      heading: "Min Nong II — Hoeing the Fields at Noon by Li Shen",
      introduction: "How much work goes into a bowl of rice? Read Li Shen’s Min Nong poem in Chinese with line-by-line pinyin, an English translation and eight illustrations.",
      pinyin: ["Chú hé rì dāng wǔ", "Hàn dī hé xià tǔ", "Shéi zhī pán zhōng cān", "Lì lì jiē xīn kǔ"],
    },
  },
  "tangshi/jing-ye-si": {
    zh: {
      title: "静夜思绘本｜李白古诗原文与英文翻译 - StoryBloom",
      heading: "静夜思",
      introduction: "床前明月光，疑是地上霜。免费阅读李白《静夜思》原文、英文翻译与八页插画，陪 4–8 岁孩子认识月光与思乡，适合亲子共读。",
    },
    en: {
      title: "Quiet Night Thoughts by Li Bai – Pinyin & English | StoryBloom",
      heading: "Quiet Night Thoughts by Li Bai — Jing Ye Si",
      introduction: "Why does Li Bai mistake moonlight for frost? Read Jing Ye Si in Chinese with pinyin and an English translation, then explore why the moon reminds him of home.",
      pinyin: ["Chuáng qián míng yuè guāng", "Yí shì dì shàng shuāng", "Jǔ tóu wàng míng yuè", "Dī tóu sī gù xiāng"],
    },
  },
  "tangshi/jue-ju-liang-ge-huang-li": {
    en: {
      title: "Two Orioles Sing in the Green Willows – Du Fu | StoryBloom",
      heading: "Two Orioles Sing in the Green Willows — Du Fu’s Jue Ju",
      introduction: "What can Du Fu see through his window? Follow the birds, mountains and boats in this four-line poem with Chinese text, pinyin and an English translation.",
      pinyin: ["Liǎng gè huáng lí míng cuì liǔ", "Yì háng bái lù shàng qīng tiān", "Chuāng hán xī lǐng qiān qiū xuě", "Mén bó dōng wú wàn lǐ chuán"],
    },
  },
  "tangshi/deng-guan-que-lou": {
    en: {
      title: "On the Stork Tower – Wang Zhihuan’s Poem in English | StoryBloom",
      heading: "On the Stork Tower by Wang Zhihuan",
      introduction: "Why climb one more floor? Read the Chinese poem with pinyin and an English translation to see how a wider view of the Yellow River gives the poem its meaning.",
      pinyin: ["Bái rì yī shān jìn", "Huáng hé rù hǎi liú", "Yù qióng qiān lǐ mù", "Gèng shàng yì céng lóu"],
    },
  },
  "tangshi/chun-xiao": {
    en: {
      title: "Spring Dawn by Meng Haoran – Pinyin & English | StoryBloom",
      heading: "Spring Dawn by Meng Haoran — Chun Xiao",
      introduction: "Birdsong wakes the poet after a night of wind and rain. Read Chun Xiao in Chinese with pinyin and an English translation. How many blossoms fell overnight?",
      pinyin: ["Chūn mián bù jué xiǎo", "Chù chù wén tí niǎo", "Yè lái fēng yǔ shēng", "Huā luò zhī duō shǎo"],
    },
  },
  "haoqi/zhong-qiu-wei-shen-me-shang-yue-chi-yue-bing": {
    zh: {
      title: "中秋节为什么要赏月、吃月饼？中秋习俗与团圆的寓意｜儿童双语绘本 - StoryBloom",
      heading: "中秋节为什么赏月、吃月饼",
      introduction: "中秋赏月、吃月饼，寄托着人们对团圆的期盼。圆月和圆月饼让人想到一家人围坐在一起。跟着小树读完这本 20 页中英双语绘本，看看为什么月饼要分着吃，八月十五的月亮又为什么不一定最圆。",
    },
  },
  "xiyouji/zhen-jia-mei-hou-wang": {
    en: {
      title: "The True and False Monkey King – A Story for Kids | StoryBloom",
      heading: "The True and False Monkey King",
      introduction: "Two Monkey Kings look exactly alike. How can the White Dragon Horse tell them apart? In this illustrated Journey to the West retelling, the rivals must mend a bridge together.",
    },
  },
  "chengyu/yu-bang-xiang-zheng": {
    en: {
      title: "The Snipe and the Clam – Chinese Idiom Explained | StoryBloom",
      heading: "The Snipe and the Clam",
      introduction: "When two rivals fight, someone else may benefit. In this retelling of the Chinese idiom yù bàng xiāng zhēng, can the bird and clam escape the fisherman together?",
    },
  },
  "qiche/jiu-hu-che-zen-yang-zheng-fen-duo-miao": {
    zh: {
      title: "救护车怎样争分夺秒？儿童交通安全绘本 | StoryBloom",
      heading: "救护车怎样争分夺秒",
      introduction: "救护车为什么鸣笛，路上的车辆怎样让行？跟着安安认识警示灯、安全距离与让行通道。免费阅读十二页中英双语插画，适合 4–8 岁亲子共读。",
    },
    en: {
      title: "Ambulances, Sirens & Road Safety for Kids | StoryBloom",
      heading: "How Ambulances Race Against Time",
      introduction: "Why do ambulances use sirens, and how do other vehicles make room? Join An’an in a free twelve-page illustrated story about warning lights, safe distances and helping an ambulance reach its destination safely.",
    },
  },
};

export function bookReadingCopy(book: LibraryBook, locale: SiteLocale = "zh") {
  return READING_COPY[`${book.seriesId}/${book.id}`]?.[locale];
}

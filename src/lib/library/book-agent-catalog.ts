import { getAllSeries, getPublishedBooks } from "@/lib/library";
import { createLibraryBookSummary } from "@/lib/library/catalog";
import { bookEnglishTitle } from "@/lib/library/english-titles";
import { libraryBookPath } from "@/lib/library/paths";
import { seriesCopy } from "@/lib/library/seo";
import { getBookTopics } from "@/lib/library/topics";
import { storyCreationHref } from "@/lib/story-creation-url";

export type BookAgentLocale = "zh" | "en";

export interface BookAgentCatalogEntry {
  id: string;
  contentId: string;
  seriesId: string;
  seriesTitle: string;
  englishSeriesTitle: string;
  title: string;
  englishTitle: string;
  subtitle: string;
  href: string;
  enHref: string;
  coverImage?: string;
  ageRange: { min: number; max: number };
  ageLabel: string;
  estimatedMinutes: number;
  bedtimeSuitable: boolean;
  tags: string[];
  topicNames: string[];
  moral?: string;
  englishMoral?: string;
  parentGuideGoal?: string;
  parentGuideQuestion?: string;
  parentGuideReminder?: string;
  parentGuideAgeTips?: {
    age4to5: string;
    age6to8: string;
  };
  searchText: string;
}

export interface BookAgentSearchOptions {
  locale?: BookAgentLocale;
  limit?: number;
}

export interface BookAgentSearchMatch {
  book: BookAgentCatalogEntry;
  score: number;
  topicScore: number;
  ageFit: "exact" | "near" | "neutral";
  matchedTerms: string[];
}

export interface BookAgentSearchResult {
  matches: BookAgentSearchMatch[];
  extractedAge: number | null;
  strongMatch: boolean;
  normalizedQuery: string;
  detectedConcepts: string[];
  missingTopicLabel: string | null;
  isBroadAgeOnly: boolean;
}

export interface BookAgentCreationSuggestion {
  label: string;
  prompt: string;
  href: string;
}

interface ConceptRule {
  id: string;
  triggers: string[];
  boostTerms: string[];
  seriesBoost?: string[];
  bookIdBoosts?: string[];
  bedtimeBoost?: boolean;
}

interface GapTopicRule {
  labelZh: string;
  labelEn: string;
  triggers: string[];
  promptZh: string;
  promptEn: string;
}

const STRONG_MATCH_THRESHOLD = 9;
const MIN_RELATED_SCORE = 5;

const CHINESE_NUMERAL_AGES: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const CONCEPT_RULES: ConceptRule[] = [
  {
    id: "fear-dark",
    triggers: [
      "怕黑",
      "关灯",
      "夜灯",
      "小灯",
      "影子",
      "黑暗",
      "dark",
      "afraid of the dark",
      "night-light",
      "night light",
      "shadow",
    ],
    boostTerms: ["怕黑", "小灯", "夜灯", "关灯", "影子", "night-light", "dark", "shadow"],
    bookIdBoosts: [
      "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
      "haoqi/ying-zi-wei-shen-me-gen-zhe-wo",
    ],
  },
  {
    id: "shyness-courage",
    triggers: [
      "胆小",
      "害羞",
      "不敢打招呼",
      "害怕",
      "不敢",
      "勇敢",
      "shy",
      "scared",
      "fear",
      "brave",
      "courage",
    ],
    boostTerms: ["胆小", "害羞", "打招呼", "害怕", "勇敢", "hello", "shy", "brave", "courage"],
    bookIdBoosts: [
      "richang/na-sheng-ni-hao-cang-zai-bei-hou",
      "richang/na-zhang-bu-gan-hua-de-bai-zhi",
      "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
    ],
  },
  {
    id: "bedtime",
    triggers: [
      "睡前",
      "睡觉",
      "晚安",
      "不肯睡",
      "哄睡",
      "入睡",
      "午睡",
      "午休",
      "失眠",
      "月亮",
      "bedtime",
      "sleep",
      "nap",
      "goodnight",
      "lullaby",
      "moon",
    ],
    boostTerms: ["睡前", "睡觉", "小灯", "月亮", "午休", "静夜思", "晚安", "sleep", "night", "moon", "nap"],
    bookIdBoosts: [
      "haoqi/wei-shen-me-yao-shui-jiao",
      "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
      "haoqi/yue-liang-wei-shen-me-gen-zhe-wo-zou",
      "tangshi/jing-ye-si",
      "richang/shui-bu-zhao-de-wu-xiu-xiao-chuang",
    ],
    bedtimeBoost: true,
  },
  {
    id: "kindergarten",
    triggers: [
      "入园",
      "幼儿园",
      "上幼儿园",
      "分离焦虑",
      "哭闹",
      "不想上学",
      "老师",
      "校门口",
      "值日生",
      "幼小衔接",
      "上小学",
      "拼音",
      "田字格",
      "书包",
      "kindergarten",
      "preschool",
      "separation anxiety",
      "school gate",
      "school bag",
      "first day of school",
    ],
    boostTerms: ["入园", "幼儿园", "再见", "校门口", "老师", "午休", "洗手间", "幼小衔接", "书包", "school", "teacher", "goodbye"],
    bookIdBoosts: [
      "sanzijing/men-kou-de-zai-jian-xiao-yi-shi",
      "richang/xiao-men-kou-de-na-yi-ci-hui-shou",
      "richang/da-ban-de-san-wei-lao-shi",
      "richang/shui-bu-zhao-de-wu-xiu-xiao-chuang",
      "richang/wo-xiang-qu-xi-shou-jian-ke-yi-ju-shou-ma",
      "richang/wo-de-xiao-shu-bao-jin-tian-zi-ji-shou",
    ],
  },
  {
    id: "emotions",
    triggers: [
      "情绪",
      "发脾气",
      "生气",
      "打人",
      "爱哭",
      "哭鼻子",
      "眼泪",
      "挫折",
      "输不起",
      "急躁",
      "耐心",
      "emotion",
      "emotions",
      "feeling",
      "feelings",
      "angry",
      "anger",
      "tantrum",
      "cry",
      "tears",
      "losing",
      "frustration",
      "patience",
    ],
    boostTerms: ["情绪", "生气", "心情", "眼泪", "输不起", "耐心", "angry", "feeling", "tears", "win", "pause"],
    bookIdBoosts: [
      "richang/sheng-qi-de-xiao-shou-fang-na-li",
      "sanzijing/mei-yi-zhong-xin-qing-dou-you-ming-zi",
      "richang/wo-hai-mei-shuo-yan-lei-jiu-lai-le",
      "richang/ba-ba-mei-you-ying",
      "sanzijing/wo-men-jia-de-zan-ting-shou-shi",
    ],
  },
  {
    id: "habits",
    triggers: [
      "好习惯",
      "习惯",
      "收拾",
      "整理",
      "收玩具",
      "玩具",
      "自理",
      "规则",
      "约定",
      "排队",
      "拖延",
      "屏幕",
      "动画片",
      "手机",
      "挑食",
      "吃饭",
      "筷子",
      "系鞋带",
      "habits",
      "habit",
      "routine",
      "tidy",
      "clean up",
      "screen time",
      "picky eater",
      "rules",
      "chores",
    ],
    boostTerms: ["习惯", "收拾", "整理", "玩具", "书包", "约定", "排队", "动画片", "手机", "habits", "tidy", "routine", "promise"],
    bookIdBoosts: [
      "sanzijing/xi-guan-hui-man-man-zhang-da",
      "richang/wan-ju-shan-li-zhao-xiao-che",
      "richang/wo-de-xiao-shu-bao-jin-tian-zi-ji-shou",
      "richang/zen-me-zhi-you-wo-zai-shou-shi",
      "richang/zhe-yi-ji-wo-hai-xiang-kan",
      "richang/zai-wan-wu-fen-zhong",
    ],
  },
  {
    id: "teamwork",
    triggers: [
      "团结",
      "合作",
      "协作",
      "齐心",
      "互助",
      "一起",
      "分工",
      "配合",
      "teamwork",
      "cooperate",
      "cooperation",
      "together",
      "working together",
      "unity",
    ],
    boostTerms: ["团结", "合作", "齐心", "同舟", "众人", "集思广益", "配合", "together", "one heart", "many hands", "same boat"],
    bookIdBoosts: [
      "chengyu/qi-xin-xie-li",
      "chengyu/tong-zhou-gong-ji",
      "yanyu/zhong-ren-shi-chai",
      "chengyu/ji-si-guang-yi",
      "chengyu/qu-chang-bu-duan",
      "qiche/gong-cheng-che-xiao-dui-jian-hao-xin-gong-yuan",
    ],
  },
  {
    id: "honesty",
    triggers: [
      "诚实",
      "撒谎",
      "说谎",
      "认错",
      "道歉",
      "守信",
      "承诺",
      "讲信用",
      "拾金不昧",
      "坦白",
      "honest",
      "honesty",
      "truth",
      "lying",
      "lie",
      "apologize",
      "sorry",
      "promise",
      "trust",
    ],
    boostTerms: ["诚实", "认错", "承诺", "信用", "拾金不昧", "开诚布公", "一诺千金", "牛奶", "honest", "promise", "sorry", "truth"],
    bookIdBoosts: [
      "sanzijing/shan-liang-cheng-shi-he-you-fen-cun",
      "richang/yi-bei-da-fan-de-niu-nai",
      "chengyu/yi-nuo-qian-jin",
      "chengyu/shi-jin-bu-mei",
      "chengyu/kai-cheng-bu-gong",
      "chengyu/fu-jing-qing-zui",
    ],
  },
  {
    id: "friendship-sharing",
    triggers: [
      "交朋友",
      "朋友",
      "友谊",
      "分享",
      "谦让",
      "社交",
      "二宝",
      "妹妹",
      "弟弟",
      "比较",
      "嫉妒",
      "拒绝",
      "friend",
      "friends",
      "friendship",
      "share",
      "sharing",
      "sibling",
      "sister",
      "brother",
      "jealous",
    ],
    boostTerms: ["朋友", "友谊", "分享", "谦让", "妹妹", "蛋糕", "孔融让梨", "管鲍之交", "friend", "share", "sister", "pear"],
    bookIdBoosts: [
      "richang/wo-ke-yi-he-ni-men-yi-qi-wan-ma",
      "richang/le-le-you-le-xin-peng-you",
      "chengyu/kong-rong-rang-li",
      "chengyu/guan-bao-zhi-jiao",
      "sanzijing/mei-mei-lai-le-wo-hai-zai-zhe-li",
      "richang/zui-hou-yi-kuai-dan-gao",
    ],
  },
  {
    id: "perseverance",
    triggers: [
      "坚持",
      "努力",
      "恒心",
      "勤奋",
      "不放弃",
      "专注",
      "专心",
      "耐心",
      "perseverance",
      "persistence",
      "never give up",
      "focus",
      "practice",
      "hard work",
    ],
    boostTerms: ["坚持", "恒心", "水滴石穿", "铁杵成针", "愚公移山", "持之以恒", "专心", "perseverance", "practice", "step by step"],
    bookIdBoosts: [
      "chengyu/shui-di-shi-chuan",
      "chengyu/tie-chu-cheng-zhen",
      "chengyu/chi-zhi-yi-heng",
      "chengyu/yu-gong-yi-shan",
      "chengyu/zhuan-xin-zhi-zhi",
      "chengyu/ban-tu-er-fei",
    ],
  },
  {
    id: "idiom",
    triggers: ["成语", "成语故事", "idiom", "idioms", "chengyu"],
    boostTerms: ["成语", "idiom"],
    seriesBoost: ["chengyu"],
  },
  {
    id: "proverb",
    triggers: ["谚语", "俗语", "proverb", "proverbs", "yanyu"],
    boostTerms: ["谚语", "proverb"],
    seriesBoost: ["yanyu"],
  },
  {
    id: "poetry",
    triggers: ["唐诗", "古诗", "诗词", "李白", "杜甫", "王维", "poem", "poems", "poetry", "tang"],
    boostTerms: ["唐诗", "古诗", "poem", "tang"],
    seriesBoost: ["tangshi"],
  },
  {
    id: "xiyouji",
    triggers: ["西游记", "孙悟空", "猪八戒", "沙僧", "唐僧", "美猴王", "金箍棒", "journey to the west", "monkey king", "wukong"],
    boostTerms: ["西游记", "悟空", "monkey king", "wukong"],
    seriesBoost: ["xiyouji"],
  },
  {
    id: "vehicles",
    triggers: [
      "汽车",
      "小车",
      "工程车",
      "挖掘机",
      "消防车",
      "救护车",
      "公交车",
      "校车",
      "出租车",
      "地铁",
      "高铁",
      "火车",
      "飞机",
      "坐飞机",
      "红绿灯",
      "交通安全",
      "安全带",
      "car",
      "cars",
      "truck",
      "trucks",
      "excavator",
      "fire truck",
      "ambulance",
      "bus",
      "train",
      "subway",
      "airplane",
      "plane",
      "flight",
      "traffic",
      "vehicle",
      "transport",
    ],
    boostTerms: ["汽车", "工程车", "消防车", "救护车", "公交车", "地铁", "高铁", "飞机", "红绿灯", "安全带", "car", "truck", "train", "airplane", "traffic"],
    seriesBoost: ["qiche"],
  },
  {
    id: "science-nature",
    triggers: [
      "科普",
      "为什么",
      "十万个为什么",
      "自然",
      "天气",
      "下雨",
      "彩虹",
      "闪电",
      "打雷",
      "星星",
      "季节",
      "动物",
      "昆虫",
      "萤火虫",
      "蝴蝶",
      "植物",
      "换牙",
      "乳牙",
      "节日",
      "春节",
      "端午",
      "中秋",
      "science",
      "why",
      "nature",
      "weather",
      "rain",
      "rainbow",
      "stars",
      "seasons",
      "animal",
      "animals",
      "butterfly",
      "firefly",
      "tooth",
      "teeth",
    ],
    boostTerms: ["科普", "为什么", "自然", "天气", "下雨", "彩虹", "动物", "换牙", "science", "why", "nature", "weather", "rainbow"],
    seriesBoost: ["haoqi"],
  },
  {
    id: "parent-communication",
    triggers: [
      "亲子沟通",
      "吼孩子",
      "发火",
      "沟通",
      "聊天",
      "放学",
      "爸爸",
      "妈妈",
      "parenting",
      "communication",
      "yelling",
      "family",
    ],
    boostTerms: ["妈妈", "爸爸", "沟通", "暂停", "放学", "mom", "dad", "family", "pause"],
    bookIdBoosts: [
      "richang/ma-ma-ni-shi-zai-xiong-wo-ma",
      "richang/ma-ma-jin-tian-you-dian-lei",
      "richang/fang-xue-lu-shang-man-man-shuo",
      "sanzijing/wo-men-jia-de-zan-ting-shou-shi",
      "sanzijing/ba-ba-de-shou-ji-xian-shui-yi-hui-er",
    ],
  },
];

// Concrete topics parents frequently ask for that currently have no dedicated book in the catalog.
const GAP_TOPIC_RULES: GapTopicRule[] = [
  {
    labelZh: "刷牙",
    labelEn: "brushing teeth",
    triggers: ["刷牙", "不爱刷牙", "牙刷", "brush teeth", "brushing teeth", "toothbrush"],
    promptZh: "晚上到了刷牙时间，原本不爱刷牙的小朋友和牙刷小卫士一起赶走牙齿上的小糖怪，爱上每天早晚刷牙",
    promptEn: "A playful bedtime story where a child teams up with a friendly toothbrush hero to chase away sugar bugs and enjoy brushing teeth.",
  },
  {
    labelZh: "看牙医",
    labelEn: "visiting the dentist",
    triggers: ["看牙医", "牙医", "补牙", "拔牙", "dentist", "dental"],
    promptZh: "小朋友第一次去看牙医有点紧张，结果发现牙医阿姨像给牙齿做体检的好朋友，躺上会升降的大椅子一点也不害怕",
    promptEn: "A reassuring picture book about a child's first visit to a gentle dentist, turning nervousness into curiosity and pride.",
  },
  {
    labelZh: "恐龙",
    labelEn: "dinosaurs",
    triggers: ["恐龙", "霸王龙", "三角龙", "dinosaur", "dinosaurs", "t-rex", "dino"],
    promptZh: "一只爱交朋友的小恐龙在森林里展开温柔有趣的探险，认识不同本领的恐龙伙伴",
    promptEn: "A warm adventure about a curious little dinosaur exploring a sunny valley and making friends with other dinosaurs.",
  },
  {
    labelZh: "去医院/打针",
    labelEn: "visiting the doctor",
    triggers: ["打针", "看医生", "去医院", "体检", "吃药", "doctor", "hospital", "shot", "vaccine"],
    promptZh: "小朋友去医院看医生有点紧张，听诊器像小火车一样在胸口听心跳，勇敢完成检查后收获大大的拥抱",
    promptEn: "A comforting story about visiting a kind doctor, listening to a heartbeat with a stethoscope, and feeling brave.",
  },
  {
    labelZh: "太空与宇航员",
    labelEn: "outer space and astronauts",
    triggers: ["太空", "宇航员", "火箭", "宇宙", "外星人", "星球", "space", "astronaut", "rocket", "planet"],
    promptZh: "小小宇航员坐上闪闪发光的火箭去太空旅行，路过彩虹星球，最后带着一颗星星梦平安回到温暖的家",
    promptEn: "A gentle bedtime space adventure where a little astronaut blasts off in a shiny rocket, waves at the planets, and returns home safely.",
  },
  {
    labelZh: "坐飞机",
    labelEn: "taking an airplane trip",
    triggers: ["坐飞机", "第一次坐飞机", "坐飞机旅行", "乘飞机", "机场", "taking a flight", "first flight", "airport"],
    promptZh: "小朋友第一次拖着小行李箱去机场坐飞机，从安检、系好安全带到透过舷窗看云海，开启开心又安心的旅程",
    promptEn: "A cheerful story about a child's first airplane trip—packing a little suitcase, buckling up, and watching fluffy clouds out the window.",
  },
  {
    labelZh: "如厕训练",
    labelEn: "potty training",
    triggers: ["如厕", "戒尿布", "拉臭臭", "小马桶", "potty", "diaper"],
    promptZh: "小朋友认识了自己的小马桶好朋友，学会听懂肚子发出的小信号，一步步告别纸尿裤",
    promptEn: "An encouraging picture book about listening to tummy signals and learning to use the little potty step by step.",
  },
  {
    labelZh: "剪头发",
    labelEn: "getting a haircut",
    triggers: ["剪头发", "理发", "剪指甲", "haircut", "barber"],
    promptZh: "害怕理发的小朋友走进理发店，发现剪刀咔嚓咔嚓像在给头发变魔术，照镜子时忍不住笑了出来",
    promptEn: "A gentle story about getting a first haircut, turning the snip-snip of scissors into a cozy and fun surprise.",
  },
  {
    labelZh: "搬家",
    labelEn: "moving to a new home",
    triggers: ["搬家", "新家", "moving house", "new home"],
    promptZh: "一家人把心爱的玩具和回忆装进纸箱搬进新家，小朋友在阳光照进来的新房间里找到了安心的新角落",
    promptEn: "A warm family story about packing favorite toys into boxes, saying goodbye to an old room, and settling into a cozy new home.",
  },
];

const ZH_FILLER_PHRASES = [
  "有没有关于",
  "有没有讲",
  "有没有",
  "帮我找",
  "帮我推荐",
  "推荐几本",
  "推荐一本",
  "请推荐",
  "推荐",
  "适合读什么",
  "适合看什么",
  "读哪本",
  "看哪本",
  "哪本好",
  "的绘本",
  "的书",
  "绘本",
  "故事书",
  "故事",
  "适合",
  "关于",
  "请问",
  "想找",
  "想看",
  "孩子",
  "宝宝",
  "小朋友",
  "小孩",
  "我家",
  "儿子",
  "女儿",
  "可以",
  "什么",
  "吗",
  "呢",
  "呀",
  "啊",
  "吧",
];

const EN_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "for",
  "to",
  "of",
  "in",
  "on",
  "at",
  "with",
  "about",
  "and",
  "or",
  "is",
  "are",
  "do",
  "does",
  "you",
  "have",
  "any",
  "some",
  "good",
  "best",
  "great",
  "nice",
  "recommend",
  "recommendation",
  "recommendations",
  "suggest",
  "find",
  "looking",
  "book",
  "books",
  "storybook",
  "storybooks",
  "story",
  "stories",
  "picture",
  "read",
  "reading",
  "kid",
  "kids",
  "child",
  "children",
  "my",
  "our",
  "son",
  "daughter",
  "year",
  "years",
  "old",
  "yr",
  "yrs",
  "yo",
  "age",
  "please",
  "can",
  "what",
  "which",
  "should",
  "we",
  "who",
]);

let cachedCatalog: BookAgentCatalogEntry[] | null = null;
let cachedCatalogMap: Map<string, BookAgentCatalogEntry> | null = null;

function buildCatalogIndex(): BookAgentCatalogEntry[] {
  const entries: BookAgentCatalogEntry[] = [];
  for (const series of getAllSeries()) {
    const englishSeriesTitle = seriesCopy(series, "en").title;
    for (const book of getPublishedBooks(series.id)) {
      const summary = createLibraryBookSummary(series, book);
      const englishTitle = bookEnglishTitle(book);
      const topics = getBookTopics(book);
      const topicNames = topics.map((topic) => topic.name);
      const tags = Array.from(
        new Set([...summary.metadata.tags, ...topicNames]),
      );

      const searchParts = [
        summary.searchText,
        englishTitle,
        englishSeriesTitle,
        book.ageLabel,
        ...topics.flatMap((topic) => [topic.name, topic.searchLabel, topic.heading]),
        book.parentGuide?.reminder,
        ...(book.parentGuide?.questions ?? []),
      ];

      entries.push({
        id: book.id,
        contentId: summary.contentId,
        seriesId: series.id,
        seriesTitle: series.title,
        englishSeriesTitle,
        title: book.title,
        englishTitle,
        subtitle: book.subtitle,
        href: libraryBookPath(book, "zh"),
        enHref: libraryBookPath(book, "en"),
        ...(summary.coverImage ? { coverImage: summary.coverImage } : {}),
        ageRange: summary.metadata.ageRange,
        ageLabel: book.ageLabel,
        estimatedMinutes: summary.metadata.estimatedMinutes,
        bedtimeSuitable: summary.metadata.bedtimeSuitable,
        tags,
        topicNames,
        ...(book.moral?.zh ? { moral: book.moral.zh } : {}),
        ...(book.moral?.en ? { englishMoral: book.moral.en } : {}),
        ...(book.parentGuide?.goal ? { parentGuideGoal: book.parentGuide.goal } : {}),
        ...(book.parentGuide?.questions?.[0]
          ? { parentGuideQuestion: book.parentGuide.questions[0] }
          : {}),
        ...(book.parentGuide?.reminder
          ? { parentGuideReminder: book.parentGuide.reminder }
          : {}),
        ...(book.parentGuide?.ageTips
          ? { parentGuideAgeTips: book.parentGuide.ageTips }
          : {}),
        searchText: searchParts.filter(Boolean).join(" ").toLowerCase(),
      });
    }
  }
  return entries;
}

export function getBookAgentCatalog(): BookAgentCatalogEntry[] {
  if (!cachedCatalog) {
    cachedCatalog = buildCatalogIndex();
    cachedCatalogMap = new Map(
      cachedCatalog.map((entry) => [entry.contentId, entry]),
    );
  }
  return cachedCatalog;
}

export function getBookAgentEntryByContentId(
  contentId: string,
): BookAgentCatalogEntry | null {
  if (!cachedCatalogMap) {
    getBookAgentCatalog();
  }
  return cachedCatalogMap?.get(contentId) ?? null;
}

export function extractAgeFromQuery(query: string): number | null {
  const normalized = query.trim().toLowerCase();

  // Range like 4-6岁 or 4到6岁 -> midpoint rounded down
  const zhRange = normalized.match(/(\d{1,2})\s*[-–~到至]\s*(\d{1,2})\s*[岁歲]/);
  if (zhRange) {
    const min = Number(zhRange[1]);
    const max = Number(zhRange[2]);
    if (min >= 1 && max <= 12) return Math.round((min + max) / 2);
  }

  const zhDigits = normalized.match(/(\d{1,2})\s*[岁歲]/);
  if (zhDigits) {
    const value = Number(zhDigits[1]);
    if (value >= 1 && value <= 12) return value;
  }

  const zhNumeral = normalized.match(/([一二两三四五六七八九十])\s*[岁歲]/);
  if (zhNumeral) {
    const value = CHINESE_NUMERAL_AGES[zhNumeral[1]];
    if (value) return value;
  }

  const enAge =
    normalized.match(/\b(\d{1,2})\s*(?:-|\s)?(?:year|yr)s?(?:-|\s)?old\b/) ??
    normalized.match(/\bage\s*(\d{1,2})\b/) ??
    normalized.match(/\b(\d{1,2})\s*(?:yo|y\.o\.)\b/);
  if (enAge) {
    const value = Number(enAge[1]);
    if (value >= 1 && value <= 12) return value;
  }

  if (normalized.includes("小班") || /\btoddler\b/.test(normalized)) return 3;
  if (normalized.includes("中班") || /\bpreschool(?:er)?\b/.test(normalized)) return 4;
  if (normalized.includes("大班") || /\bkindergarten(?:er)?\b/.test(normalized)) return 5;
  if (normalized.includes("幼小衔接") || normalized.includes("一年级")) return 6;

  return null;
}

function stripAgePhrases(text: string): string {
  return text
    .replace(/\d{1,2}\s*[-–~到至]\s*\d{1,2}\s*[岁歲]/g, " ")
    .replace(/\d{1,2}\s*[岁歲]/g, " ")
    .replace(/[一二两三四五六七八九十]\s*[岁歲]/g, " ")
    .replace(/\b\d{1,2}\s*(?:-|\s)?(?:year|yr)s?(?:-|\s)?old\b/gi, " ")
    .replace(/\bage\s*\d{1,2}\b/gi, " ")
    .replace(/\b\d{1,2}\s*(?:yo|y\.o\.)\b/gi, " ");
}

function extractQueryTerms(query: string): {
  cjkPhrases: string[];
  cjkBigrams: string[];
  latinTokens: string[];
} {
  let stripped = stripAgePhrases(query.toLowerCase());
  for (const phrase of ZH_FILLER_PHRASES) {
    stripped = stripped.split(phrase).join(" ");
  }

  const latinMatches = stripped.match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
  const latinTokens = Array.from(
    new Set(
      latinMatches.filter((token) => token.length >= 2 && !EN_STOP_WORDS.has(token)),
    ),
  );

  const cjkSpans = stripped.match(/[\u4e00-\u9fff]+/g) ?? [];
  const cjkPhrases: string[] = [];
  const cjkBigrams: string[] = [];

  for (const span of cjkSpans) {
    if (span.length >= 2) {
      cjkPhrases.push(span);
    }
    if (span.length >= 3) {
      for (let index = 0; index < span.length - 1; index += 1) {
        cjkBigrams.push(span.slice(index, index + 2));
      }
    }
  }

  return {
    cjkPhrases: Array.from(new Set(cjkPhrases)),
    cjkBigrams: Array.from(new Set(cjkBigrams)),
    latinTokens,
  };
}

function detectGapTopic(
  normalizedQuery: string,
  locale: BookAgentLocale,
): GapTopicRule | null {
  for (const rule of GAP_TOPIC_RULES) {
    if (rule.triggers.some((trigger) => normalizedQuery.includes(trigger))) {
      return rule;
    }
  }
  return null;
}

function computeAgeFit(
  ageRange: { min: number; max: number },
  extractedAge: number | null,
): { fit: "exact" | "near" | "neutral"; bonus: number } {
  if (extractedAge === null) return { fit: "neutral", bonus: 0 };
  if (extractedAge >= ageRange.min && extractedAge <= ageRange.max) {
    return { fit: "exact", bonus: 3 };
  }
  if (extractedAge >= ageRange.min - 1 && extractedAge <= ageRange.max + 1) {
    return { fit: "near", bonus: 1 };
  }
  return { fit: "neutral", bonus: -1 };
}

export function searchLibraryBooksForAgent(
  query: string,
  options: BookAgentSearchOptions = {},
): BookAgentSearchResult {
  const locale = options.locale ?? "zh";
  const limit = Math.max(1, Math.min(options.limit ?? 6, 12));
  const normalizedQuery = query.trim().toLowerCase();
  const extractedAge = extractAgeFromQuery(normalizedQuery);
  const catalog = getBookAgentCatalog();

  const { cjkPhrases, cjkBigrams, latinTokens } = extractQueryTerms(normalizedQuery);

  const triggeredConcepts = CONCEPT_RULES.filter((rule) =>
    rule.triggers.some((trigger) => normalizedQuery.includes(trigger)),
  );
  const detectedConcepts = triggeredConcepts.map((rule) => rule.id);
  const gapRule = detectGapTopic(normalizedQuery, locale);

  const explicitSeriesIds = new Set<string>();
  const boostedBookIds = new Set<string>();
  const conceptBoostTerms = new Set<string>();
  let wantsBedtime = false;

  for (const rule of triggeredConcepts) {
    rule.seriesBoost?.forEach((seriesId) => explicitSeriesIds.add(seriesId));
    rule.bookIdBoosts?.forEach((contentId) => boostedBookIds.add(contentId));
    rule.boostTerms.forEach((term) => conceptBoostTerms.add(term.toLowerCase()));
    if (rule.bedtimeBoost) wantsBedtime = true;
  }

  const hasSpecificTokens =
    cjkPhrases.length > 0 || latinTokens.length > 0 || triggeredConcepts.length > 0;
  const isBroadAgeOnly =
    extractedAge !== null && !hasSpecificTokens && !gapRule;

  // When a user only asks by age (e.g. "4岁适合读什么绘本"), return diverse age-fit highlights.
  if (isBroadAgeOnly) {
    const ageMatched = catalog.filter(
      (entry) =>
        extractedAge >= entry.ageRange.min && extractedAge <= entry.ageRange.max,
    );
    const pool = ageMatched.length > 0 ? ageMatched : catalog;
    const picked: BookAgentSearchMatch[] = [];
    const seenSeries = new Set<string>();

    for (const entry of pool) {
      if (seenSeries.has(entry.seriesId)) continue;
      seenSeries.add(entry.seriesId);
      picked.push({
        book: entry,
        score: 12,
        topicScore: 9,
        ageFit: computeAgeFit(entry.ageRange, extractedAge).fit,
        matchedTerms: [`${extractedAge}岁`],
      });
      if (picked.length >= limit) break;
    }

    return {
      matches: picked,
      extractedAge,
      strongMatch: picked.length > 0,
      normalizedQuery,
      detectedConcepts,
      missingTopicLabel: null,
      isBroadAgeOnly: true,
    };
  }

  // Determine whether the user asked primarily for a series (e.g., "推荐几本成语绘本").
  const nonSeriesConceptCount = triggeredConcepts.filter(
    (rule) => !rule.seriesBoost || rule.seriesBoost.length === 0,
  ).length;
  const isSeriesBrowseQuery =
    explicitSeriesIds.size > 0 && nonSeriesConceptCount === 0 && cjkPhrases.length <= 1 && latinTokens.length <= 2;

  const scored: BookAgentSearchMatch[] = [];

  for (const entry of catalog) {
    const titleLower = entry.title.toLowerCase();
    const enTitleLower = entry.englishTitle.toLowerCase();
    const subtitleLower = entry.subtitle.toLowerCase();
    const tagsLower = entry.tags.join(" ").toLowerCase();

    let topicScore = 0;
    const matchedTerms = new Set<string>();

    // 1. Direct query / phrase matches
    if (normalizedQuery.length >= 2 && (titleLower.includes(normalizedQuery) || enTitleLower.includes(normalizedQuery))) {
      topicScore += 20;
      matchedTerms.add(normalizedQuery);
    }

    for (const phrase of cjkPhrases) {
      if (titleLower.includes(phrase)) {
        topicScore += 12;
        matchedTerms.add(phrase);
      } else if (subtitleLower.includes(phrase) || tagsLower.includes(phrase)) {
        topicScore += 7;
        matchedTerms.add(phrase);
      } else if (entry.searchText.includes(phrase)) {
        topicScore += 4.5;
        matchedTerms.add(phrase);
      }
    }

    for (const bigram of cjkBigrams) {
      if (titleLower.includes(bigram)) {
        topicScore += 4;
        matchedTerms.add(bigram);
      } else if (subtitleLower.includes(bigram) || tagsLower.includes(bigram)) {
        topicScore += 2.2;
        matchedTerms.add(bigram);
      } else if (entry.searchText.includes(bigram)) {
        topicScore += 1.2;
        matchedTerms.add(bigram);
      }
    }

    for (const token of latinTokens) {
      if (enTitleLower.includes(token)) {
        topicScore += 10;
        matchedTerms.add(token);
      } else if (tagsLower.includes(token) || entry.englishSeriesTitle.toLowerCase().includes(token)) {
        topicScore += 5;
        matchedTerms.add(token);
      } else if (entry.searchText.includes(token)) {
        topicScore += 3;
        matchedTerms.add(token);
      }
    }

    // 2. Concept boosts
    if (boostedBookIds.has(entry.contentId)) {
      topicScore += 13;
    }

    let conceptTermHits = 0;
    for (const term of conceptBoostTerms) {
      if (titleLower.includes(term) || enTitleLower.includes(term)) {
        topicScore += 4.5;
        conceptTermHits += 1;
        matchedTerms.add(term);
      } else if (tagsLower.includes(term) || subtitleLower.includes(term)) {
        topicScore += 2.8;
        conceptTermHits += 1;
        matchedTerms.add(term);
      } else if (entry.searchText.includes(term)) {
        topicScore += 1.4;
        conceptTermHits += 1;
      }
      if (conceptTermHits >= 4) break;
    }

    // 3. Series preference (e.g. explicitly asked for 成语 / 唐诗 / 汽车)
    if (explicitSeriesIds.size > 0) {
      if (explicitSeriesIds.has(entry.seriesId)) {
        if (isSeriesBrowseQuery) {
          topicScore += 11;
        } else if (topicScore > 0) {
          topicScore += 7.5;
        }
      } else if (
        explicitSeriesIds.has("chengyu") &&
        entry.seriesId === "yanyu" &&
        topicScore > 0
      ) {
        topicScore += 2;
      }
    }

    // 4. Bedtime suitability bonus when bedtime is requested alongside relevance
    if (wantsBedtime && entry.bedtimeSuitable && topicScore > 0) {
      topicScore += 3.5;
    }

    if (topicScore < MIN_RELATED_SCORE) {
      continue;
    }

    const { fit, bonus } = computeAgeFit(entry.ageRange, extractedAge);
    scored.push({
      book: entry,
      score: Number((topicScore + bonus).toFixed(2)),
      topicScore: Number(topicScore.toFixed(2)),
      ageFit: fit,
      matchedTerms: Array.from(matchedTerms).slice(0, 6),
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.topicScore !== a.topicScore) return b.topicScore - a.topicScore;
    return a.book.contentId.localeCompare(b.book.contentId);
  });

  const topMatches = scored.slice(0, limit);
  const topTopicScore = topMatches[0]?.topicScore ?? 0;

  // If the query specifically targets a known uncataloged gap topic and didn't also
  // match a strong catalog concept, keep matches strictly relevant (often empty).
  const hasOnlyGapIntent =
    gapRule !== null &&
    triggeredConcepts.length === 0 &&
    topTopicScore < 14;

  const finalMatches = hasOnlyGapIntent ? [] : topMatches;
  const strongMatch =
    !hasOnlyGapIntent && topTopicScore >= STRONG_MATCH_THRESHOLD;

  const missingTopicLabel = gapRule
    ? locale === "en"
      ? gapRule.labelEn
      : gapRule.labelZh
    : !strongMatch
      ? extractCleanTopicPhrase(query, locale)
      : null;

  return {
    matches: finalMatches,
    extractedAge,
    strongMatch,
    normalizedQuery,
    detectedConcepts,
    missingTopicLabel,
    isBroadAgeOnly: false,
  };
}

export function extractCleanTopicPhrase(
  query: string,
  locale: BookAgentLocale = "zh",
): string {
  let cleaned = query
    .trim()
    .replace(/[？?！!。,.，、"'“”‘’《》()（）]/g, " ");

  if (locale === "zh") {
    for (const phrase of ZH_FILLER_PHRASES) {
      cleaned = cleaned.split(phrase).join(" ");
    }
  } else {
    cleaned = cleaned
      .replace(/\b(?:do you have|are there|any|picture books?|storybooks?|books?|stories?|story|about|for|recommend|looking for|please)\b/gi, " ");
  }

  cleaned = cleaned.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return query.trim().slice(0, 32);
  }
  return cleaned.slice(0, 32);
}

export const BOOK_AGENT_DOCKED_STORAGE_KEY = "storybloom.book-agent-docked";

export interface BookAgentFlightCoords {
  p0x: number;
  p0y: number;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  p3x: number;
  p3y: number;
  p4x: number;
  p4y: number;
}

export function buildBookAgentFlightArc(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): BookAgentFlightCoords {
  const dx = endX - startX;
  const dy = endY - startY;
  const ctrlX =
    startX + dx * 0.35 - Math.min(96, Math.max(36, Math.abs(dy) * 0.18));
  const ctrlY = Math.min(startY, endY) + Math.abs(dy) * 0.28;

  const sample = (t: number) => {
    const u = 1 - t;
    return {
      x: Math.round(u * u * startX + 2 * u * t * ctrlX + t * t * endX),
      y: Math.round(u * u * startY + 2 * u * t * ctrlY + t * t * endY),
    };
  };

  const p0 = sample(0);
  const p1 = sample(0.25);
  const p2 = sample(0.5);
  const p3 = sample(0.75);
  const p4 = sample(1);

  return {
    p0x: p0.x,
    p0y: p0.y,
    p1x: p1.x,
    p1y: p1.y,
    p2x: p2.x,
    p2y: p2.y,
    p3x: p3.x,
    p3y: p3.y,
    p4x: p4.x,
    p4y: p4.y,
  };
}

export function buildCreationSuggestion(
  query: string,
  locale: BookAgentLocale = "zh",
  options: { partialMatch?: boolean; missingTopicLabel?: string | null } = {},
): BookAgentCreationSuggestion {
  const normalized = query.trim().toLowerCase();
  const gapRule = detectGapTopic(normalized, locale);
  const topic =
    options.missingTopicLabel?.trim() ||
    (gapRule ? (locale === "en" ? gapRule.labelEn : gapRule.labelZh) : extractCleanTopicPhrase(query, locale));

  const prompt = gapRule
    ? locale === "en"
      ? gapRule.promptEn
      : gapRule.promptZh
    : locale === "en"
      ? `A warm, reassuring picture book about ${topic} for a young child, with a gentle everyday story and happy ending.`
      : `写一个温暖贴近日常的亲子绘本故事，陪孩子轻松体验和理解「${topic}」，画面柔和有安全感`;

  const label = options.partialMatch
    ? locale === "en"
      ? `Want a custom book specifically about ${topic}? Create one now`
      : `想要专门讲「${topic}」的绘本？直接生成专属绘本`
    : locale === "en"
      ? "Not in the library yet — create a custom storybook"
      : "馆里暂时没有这本，直接生成专属绘本";

  return {
    label,
    prompt,
    href: storyCreationHref({ locale, idea: prompt }),
  };
}

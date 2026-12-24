export type StoryInputLocale = "zh" | "en";
export type StoryProtagonistConfidence = "high" | "low";
export type StoryProtagonistSource =
  | "explicit-name"
  | "relationship-name"
  | "context-name"
  | "leading-name"
  | "no-name";

export type StoryProtagonistAnalysis = {
  candidateName: string | null;
  normalizedName: string | null;
  confidence: StoryProtagonistConfidence;
  source: StoryProtagonistSource;
};

export type StoryProtagonistChoice = {
  id: string;
  display_name: string;
};

export type StoryProtagonistMatch =
  | { status: "matched"; characterId: string }
  | { status: "confirm"; matchingCharacterIds: string[] };

const CHINESE_TIME_WORD =
  "(?:今天|昨天|明天|今晚|今早|今晨|早上|上午|中午|下午|傍晚|晚上|夜里|周末|这个周末|上个周末|下个周末|星期[一二三四五六日天]|周[一二三四五六日天]|刚刚|刚才|每天|最近|那天|这一天)";

const CHINESE_TIME_PREFIX = new RegExp(
  `^(?:${CHINESE_TIME_WORD}(?:的时候)?)[，,、：:\\s]*`,
);

const CHINESE_NAME_TRAILING_TIME = new RegExp(`${CHINESE_TIME_WORD}$`);

const CHINESE_VERB_OR_BOUNDARY =
  `(?=${CHINESE_TIME_WORD}|第一次|快开学|即将|想要|想|正在|在|和|跟|与|陪|学会|害怕|喜欢|要去|去|参加|开始|发现|遇到|帮助|带着|玩|跑|画|唱|跳|看|吃|买|拿|抱|骑|爬|[，,。.!！?？、：:\\s]|$)`;

const NON_NAME_PROTAGONISTS = new Set([
  "我",
  "我们",
  "他",
  "她",
  "它",
  "孩子",
  "宝宝",
  "小朋友",
  "女儿",
  "儿子",
  "爸爸",
  "妈妈",
  "父亲",
  "母亲",
  "家人",
  "大家",
  "主角",
  "主人公",
]);

const NON_NAME_PARTS = [
  "孩子",
  "宝宝",
  "小朋友",
  "女儿",
  "儿子",
  "爸爸",
  "妈妈",
  "父亲",
  "母亲",
  "家人",
  "大家",
  "主角",
  "主人公",
];

const CHINESE_ACTION_PREFIX =
  /^(?:第一次|想要|想|正在|在|和|跟|与|陪|学会|害怕|喜欢|要去|去|参加|开始|发现|遇到|帮助|带)/;

type ChineseNameMatch = {
  candidateName: string;
  source: Exclude<StoryProtagonistSource, "no-name">;
};

function readChineseNameMatch(
  idea: string,
  pattern: RegExp,
  source: ChineseNameMatch["source"],
): ChineseNameMatch | null {
  const candidateName = pattern
    .exec(idea)?.[1]
    ?.replace(/的$/, "")
    .replace(CHINESE_NAME_TRAILING_TIME, "")
    .trim();
  if (
    !candidateName ||
    NON_NAME_PROTAGONISTS.has(candidateName) ||
    NON_NAME_PARTS.some((part) => candidateName.includes(part)) ||
    CHINESE_ACTION_PREFIX.test(candidateName)
  ) {
    return null;
  }
  return { candidateName, source };
}

function findChineseProtagonistName(idea: string): ChineseNameMatch | null {
  const relationshipPattern = new RegExp(
    `(?:我家|我的)?(?:孩子|宝宝|女儿|儿子)\\s*[“"「『]?([\\u4e00-\\u9fff]{1,4})[”"」』]?${CHINESE_VERB_OR_BOUNDARY}`,
  );
  const aboutPattern = new RegExp(
    `关于\\s*[“"「『]?([\\u4e00-\\u9fff]{1,4})[”"」』]?${CHINESE_VERB_OR_BOUNDARY}`,
  );
  const companionPattern = new RegExp(
    `(?:爸爸|妈妈|父亲|母亲|爷爷|奶奶|外公|外婆)\\s*(?:带着?|陪着?|和|跟)\\s*[“"「『]?([\\u4e00-\\u9fff]{1,4})[”"」』]?${CHINESE_VERB_OR_BOUNDARY}`,
  );
  const leadingPattern = new RegExp(
    `^([\\u4e00-\\u9fff]{1,4})${CHINESE_VERB_OR_BOUNDARY.replace("\\|[，,。.!！?？、：:\\s]\\|$", "")}`,
  );
  const leadingSafePattern = new RegExp(
    `^([\\u4e00-\\u9fff]{1,4})(?=${CHINESE_TIME_WORD}|第一次|快开学|即将|想要|想|正在|在|和|跟|与|陪|学会|害怕|喜欢|要去|去|参加|开始|发现|遇到|帮助|带着|玩|跑|画|唱|跳|看|吃|买|拿|抱|骑|爬)`,
  );
  void leadingPattern;

  return (
    readChineseNameMatch(
      idea,
      /(?:故事的?)?(?:主角|主人公)(?:名字)?\s*(?:叫|是|名叫)\s*[“"「『]?([\u4e00-\u9fff]{1,4})[”"」』]?/,
      "explicit-name",
    ) ||
    readChineseNameMatch(
      idea,
      /(?:孩子|宝宝|女儿|儿子)(?:的)?名字\s*(?:叫|是)\s*[“"「『]?([\u4e00-\u9fff]{1,4})[”"」』]?/,
      "explicit-name",
    ) ||
    readChineseNameMatch(
      idea,
      /(?:孩子|宝宝|女儿|儿子)\s*(?:叫|名叫)\s*[“"「『]?([\u4e00-\u9fff]{1,4})[”"」』]?/,
      "explicit-name",
    ) ||
    readChineseNameMatch(idea, relationshipPattern, "relationship-name") ||
    readChineseNameMatch(
      idea,
      /(?:给|为)\s*[“"「『]?([\u4e00-\u9fff]{1,4})[”"」』]?(?=讲|做|写|创作|生成)/,
      "context-name",
    ) ||
    readChineseNameMatch(idea, aboutPattern, "context-name") ||
    readChineseNameMatch(idea, companionPattern, "context-name") ||
    readChineseNameMatch(idea, leadingSafePattern, "leading-name")
  );
}

export function stripChineseTimePrefix(idea: string) {
  let normalized = idea.trim();
  let previous = "";
  while (normalized !== previous) {
    previous = normalized;
    normalized = normalized.replace(CHINESE_TIME_PREFIX, "");
  }
  return normalized;
}

export function normalizeCharacterName(name: string) {
  return name
    .trim()
    .replace(/[的，,。.!！?？：:；;、\s]+$/g, "")
    .replace(/\s+/g, "")
    .toLocaleLowerCase();
}

export function analyzeStoryProtagonist(
  idea: string,
  locale: StoryInputLocale,
): StoryProtagonistAnalysis {
  if (locale === "zh") {
    const normalizedIdea = stripChineseTimePrefix(idea);
    const match = findChineseProtagonistName(normalizedIdea);
    const candidateName = match?.candidateName || null;
    return {
      candidateName,
      normalizedName: candidateName ? normalizeCharacterName(candidateName) : null,
      confidence: candidateName ? "high" : "low",
      source: match?.source || "no-name",
    };
  }

  const match = idea.trim().match(/^([A-Z][a-z]{1,18})(?=\s)/);
  const candidateName = match?.[1] || null;
  return {
    candidateName,
    normalizedName: candidateName ? normalizeCharacterName(candidateName) : null,
    confidence: candidateName ? "low" : "low",
    source: candidateName ? "leading-name" : "no-name",
  };
}

export function matchStoryProtagonist(
  analysis: StoryProtagonistAnalysis,
  choices: StoryProtagonistChoice[],
): StoryProtagonistMatch {
  if (!analysis.normalizedName) {
    return { status: "confirm", matchingCharacterIds: [] };
  }

  const matches = choices.filter(
    (choice) => normalizeCharacterName(choice.display_name) === analysis.normalizedName,
  );
  if (matches.length === 1) {
    return { status: "matched", characterId: matches[0].id };
  }
  return {
    status: "confirm",
    matchingCharacterIds: matches.map((choice) => choice.id),
  };
}

export function inferChildNameFromStoryIdea(
  idea: string,
  locale: StoryInputLocale,
) {
  return analyzeStoryProtagonist(idea, locale).candidateName || (locale === "zh" ? "我" : "I");
}

export type StoryEntityKind = "person" | "pet" | "object" | "scene";

export type ExtractedStoryEntity = {
  name: string;
  relation: string;
  kind: StoryEntityKind;
  isProtagonist: boolean;
};

const ZH_COMPANION_RELATIONS: Array<{ pattern: RegExp; name: string; relation: string }> = [
  { pattern: /爸爸|父亲|爹地/, name: "爸爸", relation: "爸爸" },
  { pattern: /妈妈|母亲|妈咪/, name: "妈妈", relation: "妈妈" },
  { pattern: /爷爷/, name: "爷爷", relation: "爷爷" },
  { pattern: /奶奶/, name: "奶奶", relation: "奶奶" },
  { pattern: /外公|姥爷/, name: "外公", relation: "外公" },
  { pattern: /外婆|姥姥/, name: "外婆", relation: "外婆" },
  { pattern: /哥哥/, name: "哥哥", relation: "哥哥" },
  { pattern: /姐姐/, name: "姐姐", relation: "姐姐" },
  { pattern: /弟弟/, name: "弟弟", relation: "弟弟" },
  { pattern: /妹妹/, name: "妹妹", relation: "妹妹" },
  { pattern: /老师/, name: "老师", relation: "其他家人" },
];

const EN_COMPANION_RELATIONS: Array<{ pattern: RegExp; name: string; relation: string }> = [
  { pattern: /\b(?:dad|daddy|father)\b/i, name: "Dad", relation: "Parent" },
  { pattern: /\b(?:mom|mommy|mother|mum)\b/i, name: "Mom", relation: "Parent" },
  { pattern: /\b(?:grandpa|grandfather)\b/i, name: "Grandpa", relation: "Family" },
  { pattern: /\b(?:grandma|grandmother)\b/i, name: "Grandma", relation: "Family" },
  { pattern: /\b(?:brother)\b/i, name: "Brother", relation: "Family" },
  { pattern: /\b(?:sister)\b/i, name: "Sister", relation: "Family" },
];

const ZH_PET_PATTERNS: RegExp[] = [
  /(?:小狗|狗狗|小猫|猫咪|小兔|兔子|仓鼠|鹦鹉|乌龟|金鱼|柴犬|柯基|布偶猫)/g,
];

const ZH_TOY_OBJECT_PATTERNS: RegExp[] = [
  /(?:(?:红色|蓝色|绿色|黄色|粉色|白色|黑色|棕色|紫色|橙色|金色|银色|彩色|毛绒|木头|遥控|迷你)?(?:小恐龙|恐龙玩偶|小熊玩偶|毛绒小熊|兔子玩偶|泰迪熊|毛绒玩具|变形金刚|奥特曼|乐高积木|积木|平衡车|滑板车|自行车|消防车|挖掘机|小汽车|火车玩具|玩具车|篮球|足球|风筝|小书包|雨伞))/g,
];

const ZH_SCENE_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /客厅/, name: "家里客厅" },
  { pattern: /卧室|房间/, name: "卧室" },
  { pattern: /书房/, name: "书房" },
  { pattern: /阳台/, name: "阳台" },
  { pattern: /厨房/, name: "厨房" },
  { pattern: /幼儿园/, name: "幼儿园" },
  { pattern: /游乐场|乐园/, name: "游乐场" },
  { pattern: /公园/, name: "公园" },
  { pattern: /海边|沙滩/, name: "海边" },
  { pattern: /动物园/, name: "动物园" },
  { pattern: /图书馆/, name: "图书馆" },
  { pattern: /超市/, name: "超市" },
  { pattern: /在家|家里|地板/, name: "家里" },
];

const EN_PET_PATTERN = /\b(?:puppy|dog|kitten|cat|bunny|rabbit|hamster|turtle|parrot)\b/gi;
const EN_TOY_PATTERN = /\b(?:teddy bear|plush bunny|dinosaur toy|lego|scooter|balance bike|bicycle|fire truck|kite|basketball|soccer ball)\b/gi;
const EN_SCENE_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\bliving room\b/i, name: "Living room" },
  { pattern: /\bbedroom\b/i, name: "Bedroom" },
  { pattern: /\bkindergarten|preschool\b/i, name: "Kindergarten" },
  { pattern: /\bplayground\b/i, name: "Playground" },
  { pattern: /\bpark\b/i, name: "Park" },
  { pattern: /\bbeach\b/i, name: "Beach" },
  { pattern: /\bzoo\b/i, name: "Zoo" },
  { pattern: /\bat home|home\b/i, name: "Home" },
];

export function isChildRelation(relation: string): boolean {
  const normalized = normalizeCharacterName(relation);
  return (
    normalized === "孩子" ||
    normalized === "儿子" ||
    normalized === "女儿" ||
    normalized === "宝宝" ||
    normalized === "小朋友" ||
    normalized === "child" ||
    normalized === "kid" ||
    normalized === "son" ||
    normalized === "daughter"
  );
}

// Props and locations can be the only matches for an idea without a name.
// Keep them as references and ask for a protagonist in a separate slot.
export function orderStoryCast(
  entities: ExtractedStoryEntity[],
  locale: StoryInputLocale,
  preferChild = false,
) {
  // A family adaptation needs a place for the child even if only a parent or pet was detected.
  const candidates = preferChild
    ? entities.filter(e => e.kind === "person" && isChildRelation(e.relation))
    : entities;
  const lead = candidates.find(e => e.isProtagonist && (e.kind === "person" || e.kind === "pet"))
    ?? candidates.find(e => e.kind === "person")
    ?? candidates.find(e => e.kind === "pet");
  const first: ExtractedStoryEntity = lead ?? {
    name: "", relation: locale === "zh" ? "孩子" : "Child", kind: "person", isProtagonist: true,
  };
  return [first, ...entities.filter(entity => entity !== lead)];
}

export function extractStoryEntitiesLocally(
  idea: string,
  locale: StoryInputLocale,
  maxEntities = 5,
): ExtractedStoryEntity[] {
  const trimmed = idea.trim();
  if (!trimmed) return [];

  const entities: ExtractedStoryEntity[] = [];
  const seen = new Set<string>();
  const add = (entity: ExtractedStoryEntity) => {
    const key = `${entity.kind}:${normalizeCharacterName(entity.name)}`;
    if (!entity.name.trim() || seen.has(key) || entities.length >= maxEntities) return;
    seen.add(key);
    entities.push(entity);
  };

  const protagonist = analyzeStoryProtagonist(trimmed, locale);
  const petMistakenForName = protagonist.source === "context-name" &&
    ZH_PET_PATTERNS.some(pattern => protagonist.candidateName?.match(pattern)?.includes(protagonist.candidateName));
  if (protagonist.candidateName && !petMistakenForName) {
    add({
      name: protagonist.candidateName,
      relation: locale === "zh" ? "孩子" : "Child",
      kind: "person",
      isProtagonist: true,
    });
  }

  if (locale === "zh") {
    for (const item of ZH_COMPANION_RELATIONS) {
      if (item.pattern.test(trimmed)) {
        add({
          name: item.name,
          relation: item.relation,
          kind: "person",
          isProtagonist: entities.length === 0,
        });
      }
    }
    for (const pattern of ZH_PET_PATTERNS) {
      for (const match of trimmed.matchAll(pattern)) {
        if (match[0]) {
          add({
            name: match[0],
            relation: "宠物",
            kind: "pet",
            isProtagonist: false,
          });
        }
      }
    }
    for (const pattern of ZH_TOY_OBJECT_PATTERNS) {
      for (const match of trimmed.matchAll(pattern)) {
        if (match[0]) {
          add({
            name: match[0],
            relation: "玩具",
            kind: "object",
            isProtagonist: false,
          });
        }
      }
    }
    for (const scene of ZH_SCENE_PATTERNS) {
      if (scene.pattern.test(trimmed)) {
        add({
          name: scene.name,
          relation: "场景",
          kind: "scene",
          isProtagonist: false,
        });
        break;
      }
    }
  } else {
    for (const item of EN_COMPANION_RELATIONS) {
      if (item.pattern.test(trimmed)) {
        add({
          name: item.name,
          relation: item.relation,
          kind: "person",
          isProtagonist: entities.length === 0,
        });
      }
    }
    for (const match of trimmed.matchAll(EN_PET_PATTERN)) {
      if (match[0]) {
        const label = match[0][0].toUpperCase() + match[0].slice(1).toLowerCase();
        add({
          name: label,
          relation: "Pet",
          kind: "pet",
          isProtagonist: false,
        });
      }
    }
    for (const match of trimmed.matchAll(EN_TOY_PATTERN)) {
      if (match[0]) {
        const label = match[0][0].toUpperCase() + match[0].slice(1).toLowerCase();
        add({
          name: label,
          relation: "Toy",
          kind: "object",
          isProtagonist: false,
        });
      }
    }
    for (const scene of EN_SCENE_PATTERNS) {
      if (scene.pattern.test(trimmed)) {
        add({
          name: scene.name,
          relation: "Scene",
          kind: "scene",
          isProtagonist: false,
        });
        break;
      }
    }
  }

  return entities;
}

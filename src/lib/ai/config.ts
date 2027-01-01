// Server and offline CLI only. Read credentials on demand, never cache resolved keys.
import { z } from "zod";

const url = z.string().url().refine(value => {
  try {
    const u = new URL(value);
    return !u.username && !u.password && !u.search && !u.hash &&
      (u.protocol === "https:" || (u.protocol === "http:" &&
       ["localhost","127.0.0.1","[::1]"].includes(u.hostname)));
  } catch { return false; }
});
const model = z.string().trim().min(1).max(160).regex(/^[^\s?#@]+$/);
const timeoutMs = z.number().int().min(1000).max(300000).optional();
const endpoint = z.object({
  baseUrl: url, model, timeoutMs,
  apiKeyEnv: z.string().regex(/^(?:[A-Z][A-Z0-9_]{0,80}_(?:API_KEY|GATEWAY_KEY)|(?:IMAGE|TTS|TEXT)_[A-Z0-9_]{1,72}_KEY)$/)
    .refine(k => !/^(NEXT_PUBLIC_|RESEND_|CLOUDFLARE_|SUPABASE_|R2_|KV_)/.test(k)),
}).strict();
const image = endpoint.extend({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  type: z.enum(["openai-compatible","mcp"]),
  supportsReference: z.boolean().default(false),
  weight: z.number().int().min(1).max(32).optional(),
  concurrency: z.number().int().min(1).max(16).default(1),
  size: z.string().regex(/^(auto|\d{2,4}x\d{2,4})$/).optional(),
  editFormat: z.enum(["multipart","json"]).default("multipart"),
});
const speech = endpoint.extend({
  voiceZh: model, voiceEn: model,
});
const order = z.string().max(1024).regex(/^[a-z][a-z0-9_-]*(?::(?:[1-9]|[12]\d|3[0-2]))?(?:,[a-z][a-z0-9_-]*(?::(?:[1-9]|[12]\d|3[0-2]))?)*$/);
const schema = z.object({
  imageProviders: z.array(image).min(1).max(16).optional(),
  text: endpoint.optional(),
  speech: speech.optional(),
  // Existing deployments can move routing separately from credential rotation.
  routing: z.object({
    images: order.optional(), references: order.optional(),
    imageModels: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/),model).optional(),
    manuscriptModel: model.optional(), libraryModel: model.optional(),
    libraryProvider: z.enum(["magpie","text"]).optional(),
    speechProvider: z.enum(["auto","edge","bailian","mimo","gemini","token-plan","qwen"]).optional(),
  }).strict().optional(),
}).strict().superRefine((config,ctx) => {
  const builtin = ["magpie","mengmaai","lupi","agnes","orbitix","openai","dashscope","cpa"];
  for (const value of [config.routing?.images, config.routing?.references]) {
    if (value?.split(",").some(item => !builtin.includes(item.split(":")[0]))) {
      ctx.addIssue({code:"custom",message:"Unknown built-in route"});
    }
  }
  const entries = config.imageProviders ?? [];
  if (new Set(entries.map(e => e.id)).size !== entries.length ||
      (entries.length && (config.routing?.images || config.routing?.references)) ||
      (config.speech && config.routing?.speechProvider)) {
    ctx.addIssue({code:"custom", message:"Duplicate or conflicting routes"});
  }
});

type Config = z.infer<typeof schema>;
export type ImageDefinition = z.infer<typeof image>;
export type RegisteredImage = `ai-${string}`;
let saved: { raw: string; value: Config } | undefined;
function invalid(): never { throw new Error("Invalid AI provider configuration. Check server settings."); }
function parse<T extends z.ZodTypeAny>(type:T, value:unknown):z.output<T> {
  const result = type.safeParse(value);
  if (!result.success) invalid();
  return result.data;
}

export function aiConfig(): Config {
  if (typeof window !== "undefined") invalid();
  const raw = process.env.AI_PROVIDERS_CONFIG?.trim();
  if (!raw) return {};
  if (saved?.raw === raw) return saved.value;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { invalid(); }
  const value = parse(schema,json);
  saved = {raw,value};
  return value;
}

export function credential(config: { apiKeyEnv: string }) {
  const key = process.env[config.apiKeyEnv]?.trim();
  if (!key) invalid();
  return key;
}
function simple(kind: "TEXT" | "IMAGE" | "TTS") {
  const baseUrl = process.env[kind + "_API_BASE_URL"]?.trim();
  const name = process.env[kind + "_MODEL"]?.trim();
  const apiKeyEnv = kind + "_API_KEY";
  if (!baseUrl && !name && !process.env[apiKeyEnv]?.trim()) return;
  return {baseUrl,model:name,apiKeyEnv};
}
export function textConfig() {
  const configured = aiConfig().text;
  if (configured) return configured;
  const fields = simple("TEXT");
  return fields && parse(endpoint,fields);
}
export function speechConfig() {
  const configured = aiConfig().speech;
  if (configured) return configured;
  if (aiConfig().routing?.speechProvider) return;
  const fields = simple("TTS");
  return fields && parse(speech,{...fields,voiceZh:process.env.TTS_VOICE_ZH,voiceEn:process.env.TTS_VOICE_EN});
}
function images() {
  const config = aiConfig();
  if (config.imageProviders) return config.imageProviders;
  if (config.routing?.images || config.routing?.references) return;
  const fields = simple("IMAGE");
  if (!fields) return;
  const flag = process.env.IMAGE_SUPPORTS_REFERENCE?.trim().toLowerCase() || "1";
  if (!["0","1","false","true"].includes(flag)) invalid();
  return [parse(image,{
    ...fields, id:"default", type:"openai-compatible",
    supportsReference:flag === "1" || flag === "true",
    size:process.env.IMAGE_SIZE || undefined, editFormat:process.env.IMAGE_EDIT_FORMAT || undefined,
  })];
}
export function hasRegisteredImages() { return Boolean(images()); }
export function registeredImage(id: string) {
  return images()?.find(entry => "ai-" + entry.id === id);
}
export function imageOrder(reference:boolean) {
  const list = images();
  if (list) return list.filter(e => !reference || e.supportsReference)
    .map(e => "ai-" + e.id + (e.weight ? ":" + e.weight : "")).join(",");
  const routes = aiConfig().routing;
  return reference ? routes?.references : routes?.images;
}
export function imageModel(id:string) {
  return aiConfig().routing?.imageModels?.[id];
}

const active = new Map<string, { count:number; waiting:Array<() => void> }>();
// Per isolate. A queued request never holds a shared circuit recovery lease.
export async function withImageSlot<T>(entry:ImageDefinition, work:()=>Promise<T>):Promise<T> {
  const state = active.get(entry.id) ?? {count:0,waiting:[]};
  active.set(entry.id,state);
  if (state.count >= entry.concurrency) await new Promise<void>(resume => state.waiting.push(resume));
  else state.count++;
  try { return await work(); }
  finally {
    const next = state.waiting.shift();
    if (next) next();
    else if (--state.count === 0) active.delete(entry.id);
  }
}

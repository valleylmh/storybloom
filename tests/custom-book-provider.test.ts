import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import { customImageConfig, generateCustomOutline, requestCustomImage } from "@/lib/custom-book/provider";
import { customDraftSchema } from "@/lib/custom-book/schema";
import { createWorkbenchDraft } from "@/lib/custom-workbench";
import { requestEditorialText } from "@/lib/story-generator";

const fetcher = vi.fn();
const sampling = {system:"JSON only", user:"故事", temperature:0.6, topP:0.85, pageCount:8};
const answer = (content:string) => Response.json({choices:[{message:{content}}]});
const refs = [{bytes:new Uint8Array([1,2,3]),label:"hero"}];
let encoded: string;

beforeEach(async () => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  for (const key of ["CUSTOM_BOOK_IMAGE_API_KEY","CUSTOM_BOOK_IMAGE_BASE_URL","CUSTOM_BOOK_IMAGE_MODEL","CUSTOM_BOOK_TEXT_MODEL","CPA_API_KEY","CPA_BASE_URL","STORY_TEXT_MAGPIE_PRIMARY_MODEL"]) vi.stubEnv(key, "");
  vi.stubEnv("IMAGE_PROVIDER_ORDER", "magpie,orbitix");
  vi.stubEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER", "orbitix:1,magpie:1");
  vi.stubEnv("MAGPIE_IMAGE_MODELS", "test/book-model");
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL", "https://gateway.example/mcp");
  vi.stubEnv("MAGPIE_IMAGE_GATEWAY_KEY", "gateway");
  vi.stubEnv("ORBITIX_API_KEY", "orbitix");
  vi.stubEnv("ORBITIX_BASE_URL", "https://image.example/v1");
  vi.stubEnv("ORBITIX_IMAGE_MODEL", "configured-edit");
  vi.stubEnv("ORBITIX_IMAGE_REQUEST_DELAY_MS", "0");
  vi.stubEnv("STORY_TEXT_PROVIDER", "bailian");
  vi.stubEnv("BAILIAN_TEXT_BASE_URL", "https://writer.example/v1");
  vi.stubEnv("BAILIAN_TOKEN_KEY", "writer");
  vi.stubEnv("STORY_TEXT_MODEL", "qwen3.6-flash");
  encoded = (await sharp({create:{width:2,height:3,channels:3,background:"white"}}).png().toBuffer()).toString("base64");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("workbench routing without legacy credentials", () => {
  it("uses the configured Magpie model and workbench aspect ratio", async () => {
    expect(customImageConfig().model).toBe("test/book-model");
    fetcher.mockResolvedValue(Response.json({result:{content:[{type:"image",mimeType:"image/png",data:encoded}]}}));
    const bytes = await requestCustomImage("cover", [], "1024x1536", "old-job");
    expect((await sharp(bytes).metadata()).format).toBe("jpeg");
    expect(JSON.parse(fetcher.mock.calls[0][1].body).params.arguments).toMatchObject({model:"test/book-model",size:"1024x1536",prompt:"cover"});
  });

  it("preserves lettering and ordered reference labels for Orbitix edits", async () => {
    fetcher.mockResolvedValue(Response.json({data:[{b64_json:encoded}]}));
    const prompt = "字".repeat(6100)+"末尾";
    await requestCustomImage(prompt, [...refs,{...refs[0],label:"cover"}], "1536x1024", "old-job");
    expect(fetcher.mock.calls[0][0]).toBe("https://image.example/v1/images/edits");
    const form = fetcher.mock.calls[0][1].body as FormData;
    expect(form.get("model")).toBe("configured-edit");
    expect(form.get("size")).toBe("1536x1024");
    expect(form.get("prompt")).toBe(prompt+"\nReference 1: hero\nReference 2: cover");
    expect(form.getAll("image[]")).toHaveLength(2);
  });

  it("never fetches an arbitrary edit result URL or retries a possibly billed request", async () => {
    fetcher.mockResolvedValue(Response.json({data:[{url:"http://127.0.0.1/private"}]}));
    await expect(requestCustomImage("edit",refs,"1536x1024","old-job")).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("respects weighted routes for interior pages and uses the spread start page", async () => {
    vi.stubEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER", "orbitix:2,magpie:1");
    fetcher.mockResolvedValue(Response.json({result:{content:[{type:"image",mimeType:"image/png",data:encoded}]}}));
    await requestCustomImage("third", refs, "1536x1024", "old-job", 3);
    expect(fetcher.mock.calls[0][0]).toBe("https://gateway.example/mcp");
  });

  it("switches to Magpie on a rejected edit and preserves the reference", async () => {
    vi.stubEnv("ORBITIX_IMAGE_MODEL", "limited-edit");
    fetcher.mockResolvedValueOnce(Response.json({error: "rate limit"}, {status: 429}))
      .mockResolvedValueOnce(Response.json({result:{content:[{type:"image",mimeType:"image/png",data:encoded}]}}));
    await requestCustomImage("spread", refs, "1536x1024", "old-job");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).params.arguments).toMatchObject({
      size: "1536x1024", reference_images: ["data:image/jpeg;base64,AQID"],
      prompt: "spread\nReference 1: hero",
    });
  });

  it("stops on an ambiguous timeout without submitting to a second provider", async () => {
    vi.stubEnv("ORBITIX_IMAGE_MODEL", "pending-edit");
    fetcher.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await expect(requestCustomImage("edit", refs, "1536x1024", "old-job"))
      .rejects.toMatchObject({errorClass:"pending_result"});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps explicit workbench overrides isolated", async () => {
    vi.stubEnv("CUSTOM_BOOK_IMAGE_API_KEY","dedicated");
    vi.stubEnv("CUSTOM_BOOK_IMAGE_BASE_URL","https://dedicated.example/v1");
    fetcher.mockResolvedValue(Response.json({data:[{b64_json:encoded}]}));
    await requestCustomImage("prompt",refs,"1536x1024","gpt-image-2");
    expect(fetcher.mock.calls[0][0]).toBe("https://dedicated.example/v1/images/edits");
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer dedicated");
  });

  it("does not use legacy credentials even when present",async()=>{
    vi.stubEnv("CPA_API_KEY","old");
    vi.stubEnv("CPA_BASE_URL","https://old.example");
    vi.stubEnv("STORY_TEXT_PROVIDER","cpa");
    vi.stubEnv("IMAGE_PROVIDER_ORDER","cpa");
    vi.stubEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER","cpa");
    expect(customImageConfig).toThrow();
    await expect(requestEditorialText(sampling)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("editorial drafts and outlines",()=>{
  it("uses the configured text provider and validates custom pages",async()=>{
    const d=createWorkbenchDraft();
    delete d.cover;
    d.pages.forEach(p=>delete p.asset);
    d.characters.forEach(c=>delete c.asset);
    const draft=customDraftSchema.parse(d);
    const pages=Array.from({length:d.pageCount},()=>({text:"故事",scene:"forest",characters:[]}));
    fetcher.mockResolvedValueOnce(answer(JSON.stringify({pages}))).mockResolvedValueOnce(answer('{"pages":[]}'));
    expect((await generateCustomOutline(draft)).pages[0].scene).toBe("forest");
    const [url,init]=fetcher.mock.calls[0];
    expect(url).toBe("https://writer.example/v1/chat/completions");
    expect(JSON.parse(init.body)).toMatchObject({model:"qwen3.6-flash",enable_thinking:false,response_format:{type:"json_object"}});
    await expect(generateCustomOutline(draft)).rejects.toThrow("页数");
  });
  it("uses the manuscript primary and falls back to Agnes on a transient failure",async()=>{
    vi.stubEnv("STORY_TEXT_PROVIDER","agnes");
    vi.stubEnv("STORY_TEXT_MAGPIE_PRIMARY_MODEL","primary");
    vi.stubEnv("AGNES_API_KEY","agnes");
    vi.stubEnv("STORY_TEXT_MODEL","fallback");
    fetcher.mockResolvedValueOnce(new Response("",{status:503})).mockResolvedValueOnce(answer("{}"));
    expect(await requestEditorialText(sampling)).toBe("{}");
    expect(fetcher.mock.calls.map(([url,init])=>[url,JSON.parse(init.body).model,init.headers.Authorization])).toEqual([
      ["https://gateway.example/v1/chat/completions","primary","Bearer gateway"],
      ["https://apihub.agnes-ai.com/v1/chat/completions","fallback","Bearer agnes"],
    ]);
  });
  it("never substitutes a mock story for an editorial draft",async()=>{
    vi.stubEnv("STORY_TEXT_PROVIDER","mock");
    await expect(requestEditorialText(sampling)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

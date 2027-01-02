import {it, expect,vi,afterEach,beforeEach} from "vitest";
import { aiConfig, imageOrder, registeredImage, withImageSlot } from "@/lib/ai/config";
import { getImageToImageProviderForPage, getProviderForPage, generateReferenceImage } from "@/lib/image-generator";
import { isDynamicPool } from "@/lib/illustration-dispatch";
import { getStoryTextEndpoint, getStoryTextModelLabel, requestEditorialText } from "@/lib/story-generator";
import { resolveNarrationRequest, prepareNarrationAudio } from "@/lib/narration-audio-server";

const fetcher = vi.fn();
const baseUrl="https://ai.example.org/v1";
const primary={id:"primary",baseUrl,apiKeyEnv:"PRIMARY_API_KEY",model:"art",type:"openai-compatible"};
const secondary={...primary,id:"secondary",apiKeyEnv:"SECONDARY_API_KEY",type:"mcp",supportsReference:true};
const config=(fields:unknown)=>vi.stubEnv("AI_PROVIDERS_CONFIG",JSON.stringify(fields));
beforeEach(()=>{
  fetcher.mockReset();
  vi.stubGlobal("fetch",fetcher);
  vi.stubEnv("PRIMARY_API_KEY","fake-primary");
  vi.stubEnv("SECONDARY_API_KEY","fake-secondary");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","");
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});

it("routes edits only to opted-in MCP providers and separates their credentials",async()=>{
  config({imageProviders:[{...primary,weight:2},secondary]});
  expect([1,2,3].map(page=>getProviderForPage(page))).toEqual(["ai-primary","ai-primary","ai-secondary"]);
  expect(getImageToImageProviderForPage(1)).toBe("ai-secondary");
  fetcher.mockResolvedValue(Response.json({result:{content:[{type:"image",data:"YWJj",mimeType:"image/png"}]}}));
  const ref="data:image/jpeg;base64,YWJj";
  expect(await generateReferenceImage({prompt:"scene",referenceImages:[ref]})).toContain("YWJj");
  const [url,init]=fetcher.mock.calls[0];
  expect(url).toBe(baseUrl);
  expect(init.redirect).toBe("manual");
  expect(init.headers.Authorization).toBe("Bearer fake-secondary");
  expect(JSON.parse(init.body).params.arguments.reference_images).toEqual([ref]);
});
it("does not fall through to legacy credentials on disabled references",async()=>{
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL","https://other.example/mcp");
  config({imageProviders:[primary]});
  expect(imageOrder(true)).toBe("");
  expect(getImageToImageProviderForPage(1)).toBeUndefined();
  await expect(generateReferenceImage({prompt:"scene",referenceImages:["data:image/png;base64,YWJj"]})).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it("uses multipart edits with the simple API",async()=>{
  vi.stubEnv("IMAGE_API_KEY","fake-primary");
  vi.stubEnv("IMAGE_API_BASE_URL",baseUrl);
  vi.stubEnv("IMAGE_MODEL","draw");
  fetcher.mockResolvedValue(Response.json({data:[{b64_json:"YWJj"}]}));
  await generateReferenceImage({prompt:"scene",referenceImages:["data:image/png;base64,YWJj"]});
  const [url,init]=fetcher.mock.calls[0];
  expect(url).toBe(baseUrl+"/images/edits");
  expect(init.redirect).toBe("manual");
  expect(init.body.get("model")).toBe("draw");
  expect(init.body.getAll("image[]")).toHaveLength(1);
});
it("allows four independently named routes and bounds per-route work",async()=>{
  vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
  config({imageProviders:["a","b","c","d"].map(id=>({...primary,id,concurrency:2,weight:1}))});
  expect(isDynamicPool(new Set([1,2,3,4].map(p=>getProviderForPage(p))))).toBe(true);
  let active=0,peak=0;
  const calls=Array.from({length:6},()=>withImageSlot(registeredImage("ai-a")!,async()=>{
    active++;peak=Math.max(active,peak);await Promise.resolve();active--;
  }));
  await Promise.all(calls);expect(peak).toBe(2);
});
it.each([{imageProviders:[primary,primary]},{text:{...primary,apiKey:"do-not-log"}},{imageProviders:[{...primary,apiKeyEnv:"RESEND_API_KEY"}]},{imageProviders:[{...primary,baseUrl:"https://user:do-not-log@ai.example"}]},{routing:{images:"typo"}}])("rejects malformed or unsafe settings with a fixed diagnostic",bad=>{
  config(bad);
  expect(aiConfig).toThrow(/^Invalid AI provider configuration. Check server settings.$/);
});
it("routes text through a generic chat endpoint, replacing stale legacy settings",async()=>{
  vi.stubEnv("STORY_TEXT_PROVIDER","agnes");
  vi.stubEnv("TEXT_API_BASE_URL",baseUrl+"/");
  vi.stubEnv("TEXT_MODEL","writer");vi.stubEnv("TEXT_API_KEY","fake-writer");
  expect(getStoryTextEndpoint()?.provider).toBe("compatible");
  expect(getStoryTextModelLabel()).toBe("writer");
  fetcher.mockResolvedValue(Response.json({choices:[{message:{content:"{}"}}]}));
  expect(await requestEditorialText({system:"JSON",user:"draft",temperature:0.5,topP:1,pageCount:8})).toBe("{}");
  expect(fetcher.mock.calls[0][0]).toBe(baseUrl+"/chat/completions");
  expect(JSON.parse(fetcher.mock.calls[0][1].body).model).toBe("writer");
});
it("isolates voices, cache keys and speech credentials",async()=>{
  vi.stubEnv("TTS_API_KEY","fake-speaker");vi.stubEnv("TTS_API_BASE_URL",baseUrl);
  vi.stubEnv("TTS_MODEL","speaker");vi.stubEnv("TTS_VOICE_EN","light");vi.stubEnv("TTS_VOICE_ZH","soft");
  const zh=await resolveNarrationRequest({text:"hi",mode:"zh"});
  const en=await resolveNarrationRequest({text:"hi",mode:"en"});
  expect(zh.voice).toBe("soft");expect(en.voice).toBe("light");
  expect(JSON.stringify(zh)).not.toContain("fake-speaker");
  vi.stubEnv("TTS_MODEL","another");
  expect((await resolveNarrationRequest({text:"hi",mode:"zh"})).cacheKey).not.toBe(zh.cacheKey);
  vi.stubEnv("TTS_MODEL","speaker");
  fetcher.mockResolvedValue(new Response("ID3audio",{headers:{"content-type":"audio/mpeg"}}));
  expect((await prepareNarrationAudio(en)).format).toBe("mp3");
  expect(fetcher.mock.calls[0][1].redirect).toBe("manual");
  expect(fetcher.mock.calls[0][0]).toBe(baseUrl+"/audio/speech");
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({model:"speaker",voice:"light",input:"hi"});
});
it("preserves built-in routing when order moves to JSON",()=>{
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL","https://gateway.example/mcp");
  vi.stubEnv("ORBITIX_API_KEY","fake");
  vi.stubEnv("IMAGE_PROVIDER_ORDER","orbitix,magpie");
  const before=getProviderForPage(1);
  config({routing:{images:"orbitix,magpie",references:"magpie"}});
  vi.stubEnv("IMAGE_PROVIDER_ORDER","");
  expect(getProviderForPage(1)).toBe(before);expect(getImageToImageProviderForPage(1)).toBe("magpie");
});

it("does not resubmit paid jobs on an ambiguous transport failure",async()=>{
  config({imageProviders:[{...primary,supportsReference:true},secondary]});
  fetcher.mockRejectedValue(new DOMException("timeout","TimeoutError"));
  await expect(generateReferenceImage({prompt:"scene",referenceImages:["data:image/png;base64,YWJj"]}))
    .rejects.toMatchObject({errorClass:"pending_result"});
  expect(fetcher).toHaveBeenCalledOnce();
});
it("rejects a missing API key before fetching",async()=>{
  config({text:{baseUrl,model:"writer",apiKeyEnv:"UNKNOWN_API_KEY"}});
  expect(getStoryTextEndpoint).toThrow("Invalid AI provider configuration");
  expect(fetcher).not.toHaveBeenCalled();
});
it("never routes private voice samples to the compatible speech service",async()=>{
  config({speech:{baseUrl,apiKeyEnv:"PRIMARY_API_KEY",model:"read",voiceZh:"one",voiceEn:"two"}});
  vi.stubEnv("MIMO_API_KEY","fixture");
  const req=await resolveNarrationRequest({text:"test"}, {trialVoice:{contentType:"audio/mpeg",base64:"YWJj",sha256:"fixture"}});
  expect(req.publicVoice).toBe("trial-voice");
  expect(req.model).not.toBe("compatible-speech");
  expect(req.disablePersistentCache).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
});
it("uses generation and JSON edit endpoints without sharing credentials between routes",async()=>{
  const {requestCustomImage}=await import("@/lib/custom-book/provider");
  const sharp=(await import("sharp")).default;
  const data=await sharp({create:{width:4,height:4,channels:3,background:"blue"}}).png().toBuffer();
  config({imageProviders:[primary,{...secondary,type:"openai-compatible",editFormat:"json"}]});
  fetcher.mockImplementation(async()=>Response.json({data:[{b64_json:data.toString("base64")}]}));
  await requestCustomImage("cover",[],"1024x1536","old");
  await requestCustomImage("edit",[{bytes:data,label:"hero"}],"1536x1024","old");
  expect(fetcher.mock.calls.map(([url,init])=>[url,init.headers.Authorization])).toEqual([
    [baseUrl+"/images/generations","Bearer fake-primary"],[baseUrl+"/images/edits","Bearer fake-secondary"],
  ]);
  expect(JSON.parse(fetcher.mock.calls[1][1].body).images).toHaveLength(1);
});

it("rejects image redirects without forwarding the key or accepting a redirect body", async () => {
  config({imageProviders:[{...primary,supportsReference:true}]});
  fetcher.mockResolvedValueOnce(Response.json({data:[{b64_json:"YWJj"}]},{
    status:302, headers:{Location:"https://other.example/image"},
  }));
  await expect(generateReferenceImage({prompt:"scene",referenceImages:["data:image/png;base64,YWJj"]})).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1].redirect).toBe("manual");
});

it("uses central image settings for multipart edits without changing provider IDs", async () => {
  vi.stubEnv("ORBITIX_API_KEY", "fake-orbitix");
  vi.stubEnv("ORBITIX_BASE_URL", "https://old.example.org");
  vi.stubEnv("ORBITIX_IMAGE_MAX_ATTEMPTS", "1");
  config({
    routing: { images: "orbitix", references: "orbitix", imageModels: {orbitix:"old"} },
    imageSettings: { orbitix: {
      baseUrl, model:"art", size:"1024x768", timeoutMs:17000,
      maxAttempts:2, retryDelayMs:0, requestDelayMs:0,
    } },
  });
  const timeout = vi.spyOn(AbortSignal, "timeout");
  try {
    fetcher.mockResolvedValueOnce(Response.json({error:{message:"busy"}}, {status:429}))
      .mockResolvedValueOnce(Response.json({data:[{b64_json:"YWJj"}]}));
    expect(getImageToImageProviderForPage(1)).toBe("orbitix");
    await generateReferenceImage({prompt:"scene",referenceImages:["data:image/png;base64,YWJj"]});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledWith(17000);
    const [url,init] = fetcher.mock.calls[1];
    expect(url).toBe(baseUrl+"/images/edits");
    expect(init.body.get("model")).toBe("art");
    expect(init.body.get("size")).toBe("1024x768");
    expect(init.headers.Authorization).toBe("Bearer fake-orbitix");
  } finally { timeout.mockRestore(); }
});

it("shares a centrally configured gateway with the manuscript service", async () => {
  vi.stubEnv("MAGPIE_IMAGE_GATEWAY_KEY","fake-gateway");
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL","");
  vi.stubEnv("STORY_TEXT_PROVIDER","agnes");
  config({
    imageSettings:{magpie:{endpoint:"https://gateway.example/mcp",model:"draw",quality:"high"}},
    routing:{manuscriptModel:"write",images:"magpie"},
  });
  expect(getProviderForPage(1)).toBe("magpie");
  fetcher.mockResolvedValue(Response.json({choices:[{message:{content:"ok"}}]}));
  await requestEditorialText({system:"s",user:"u",temperature:0.5,topP:1,pageCount:8});
  expect(fetcher.mock.calls[0][0]).toBe("https://gateway.example/v1/chat/completions");
});

it.each([
  {orbitix:{baseUrl:"https://host.example/v1?token=private"}},
  {magpie:{endpoint:"https://user:pass@host.example/mcp"}},
  {agnes:{apiKey:"inline"}},
  {openai:{maxAttempts:0}},
  {lupi:{timeoutMs:300001}},
  {unknown:{}},
])("rejects invalid built-in image options before dispatch", imageSettings => {
  config({imageSettings});
  expect(aiConfig).toThrow("Invalid AI provider configuration");
  expect(fetcher).not.toHaveBeenCalled();
});

it("mixes built-in and independent models on one gateway without reusing a retired route", async () => {
  vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY", "4");
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL",baseUrl);
  vi.stubEnv("MAGPIE_IMAGE_GATEWAY_KEY","fake");
  vi.stubEnv("ORBITIX_API_KEY","retired");
  vi.stubEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER","orbitix");
  const routes = ["magpie","ai-north","ai-south","lupi"];
  config({
    imageProviders:["north","south"].map(id => ({...secondary,id,model:id})),
    routing:{images:"ai-south,magpie",references:routes.map(id=>id+":1").join(",")},
  });
  expect(getProviderForPage(1)).toBe("ai-south");
  const plan=Array.from({length:8},(_,i)=>getImageToImageProviderForPage(i+1));
  expect(plan).toEqual([...routes,...routes]);
  expect(isDynamicPool(new Set(plan))).toBe(true);
  const {requestBookImage}=await import("@/lib/image-generator");
  const dataUri="data:image/png;base64,YWJj";
  let peak=0,active=0;
  fetcher.mockImplementation(async()=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,10));
    active--;
    return Response.json({result:{content:[{type:"image",data:"YWJj",mimeType:"image/png"}]}});
  });
  await Promise.all(routes.map((_,i)=>requestBookImage("scene",[{dataUri,label:"hero"}],"1024x1024",i+1)));
  expect(peak).toBe(4);
  const args=fetcher.mock.calls.map(([url,init])=>{
    expect(url).toBe(baseUrl);
    return JSON.parse(init.body).params.arguments;
  });
  expect(args.map(a=>a.model)).toEqual(expect.arrayContaining(["north","south"]));
  expect(args.every(a=>a.reference_images[0]===dataUri)).toBe(true);
});

it.each([
  {images:"ai-primary",references:"ai-primary"},
  {images:"ai-unknown",references:"ai-secondary"},
  {images:"magpie"},
])("rejects unsafe or incomplete mixed routing", routing=>{
  config({imageProviders:[primary,secondary],routing});
  expect(aiConfig).toThrow("Invalid AI provider configuration");
  expect(fetcher).not.toHaveBeenCalled();
});

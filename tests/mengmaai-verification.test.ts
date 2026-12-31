import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const model = "mengmaai/gpt-image-2.6-flare";
const message = "no image: mengmaai.pro: 428 Precondition Required: 使用前需要完成随机验证 https://test.invalid/never-log-this";
const inline = () => Response.json({ result: { content: [{ type: "image", data: "YWJj" }] } });
const denied = () => Response.json({ result: { isError: true, content: [{ type: "text", text: message }] } });
const blocked = { errorClass: "circuit_open" };
const verification = { httpStatus: 428, reason: "verification_required" };

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  for (const key of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "IMAGE_CIRCUIT_COOLDOWN_MINUTES"]) vi.stubEnv(key, "");
  vi.stubEnv("MAGPIE_IMAGE_MCP_URL", "https://test.invalid/mcp");
  vi.stubEnv("MAGPIE_IMAGE_MODELS", "codex/gpt-image-2");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("@/lib/illustration-quality");
});

describe("Mengmaai verification pause", () => {
  it.each([
    () => new Response(null, { status: 428 }),
    () => Response.json({ error: { message } }, { status: 502 }),
    () => Response.json({ error: { code: 428 } }),
    () => Response.json({ error: { code: -32000, message } }),
    () => Response.json({ result: { content: [{ type: "text", text: message }] } }),
    denied,
  ])("opens on the first explicit 428, sanitizes details and resets on successful demand", async reply => {
    const { requestMagpieMcpImage } = await import("@/lib/magpie-image-mcp-server");
    const send = vi.fn().mockImplementationOnce(reply).mockImplementationOnce(denied).mockImplementation(inline);
    vi.stubGlobal("fetch", send);
    const call = () => requestMagpieMcpImage({ route: "mengmaai", prompt: "Book" });
    await expect(call()).rejects.toMatchObject(verification);
    vi.advanceTimersByTime(299999);
    await expect(call()).rejects.toMatchObject(blocked);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await expect(call()).rejects.toMatchObject(verification);
    await expect(call()).rejects.toMatchObject(blocked);
    expect(vi.mocked(console.warn).mock.calls.flat().filter(e =>
      e.operation === "illustration.circuit" && e.status === "verification_required")).toHaveLength(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("never-log-this");
    vi.advanceTimersByTime(300000);
    expect(send).toHaveBeenCalledTimes(2);
    await expect(call()).resolves.toMatch(/^data:image/);
    await expect(call()).resolves.toMatch(/^data:image/);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("handles a terminal verification result without polling or submitting twice", async () => {
    const { requestMagpieMcpImage } = await import("@/lib/magpie-image-mcp-server");
    const send = vi.fn().mockResolvedValueOnce(Response.json({ result: {
      _meta: { "usemagpie.ai/pending": "test-job-123" },
    } })).mockImplementationOnce(denied);
    vi.stubGlobal("fetch", send);
    const call = () => requestMagpieMcpImage({route:"mengmaai",prompt:"Book"});
    const check = expect(call()).rejects.toMatchObject(verification);
    await vi.advanceTimersByTimeAsync(1600);
    await check;
    await expect(call()).rejects.toMatchObject(blocked);
    expect(send.mock.calls.map(([_,init])=>JSON.parse(init.body).params.name)).toEqual(["generate_image","generation_result"]);
  });

  it("immediately hands off to Codex and skips only the blocked channel for the next page", async () => {
    vi.doMock("@/lib/illustration-quality", () => ({inspectIllustrationQuality: async () => ({status:"passed",warnings:[]})}));
    const { generateIllustration } = await import("@/lib/image-generator");
    const models: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_,init) => {
      const selected = JSON.parse(init.body).params.arguments.model;
      models.push(selected);
      return selected === model ? denied() : inline();
    }));
    for (const pageNumber of [1,2]) {
      const result = await generateIllustration("Book",1,{pageNumber,fallbackProviders:["mengmaai","magpie"]});
      expect(result.provider).toBe("magpie");
      expect(result.attempts[0].errorClass).toBe(pageNumber === 1 ? "upstream_4xx" : "circuit_open");
    }
    expect(models).toEqual([model,"codex/gpt-image-2","codex/gpt-image-2"]);
  });

  it("shares the pause between instances and admits exactly one recovery probe", async () => {
    vi.stubEnv("KV_REST_API_URL","https://redis.invalid");
    vi.stubEnv("KV_REST_API_TOKEN","mock");
    let state = "";
    vi.stubGlobal("fetch", vi.fn(async (_,init) => {
      const input = JSON.parse(init.body);
      function cas(args: string[]) {
        if (state !== args[4]) return {result:state};
        state = args[5];
        return {result:"OK"};
      }
      return Response.json(Array.isArray(input[0]) ? input.map(cas) : cas(input));
    }));
    const a = await import("@/lib/image-circuit");
    vi.resetModules();
    const b = await import("@/lib/image-circuit");
    const run = vi.fn(async () => "ok");
    await expect(a.withImageCircuit("mengmaai",model,async()=>{throw new Error(message)})).rejects.toMatchObject(verification);
    expect(JSON.parse(state).verificationRequired).toBe(true);
    await expect(b.withImageCircuit("mengmaai",model,run)).rejects.toMatchObject(blocked);
    vi.advanceTimersByTime(300000);
    const attempts = await Promise.allSettled([a,b].map(m=>m.withImageCircuit("mengmaai",model,run)));
    expect(run).toHaveBeenCalledOnce();
    expect(attempts.filter(a=>a.status==="fulfilled")).toHaveLength(1);
    expect(JSON.parse(state).level).toBe(0);
  });
});

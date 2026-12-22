import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GenerationProviderError } from "@/lib/generation-error";
import { withImageCircuit, imageResponseError } from "@/lib/image-circuit";
import { createGenerationLogPayload } from "@/lib/generation-observability";

const minute = 60000;
const fail = async () => { throw new GenerationProviderError("timeout"); };
const pass = async () => "image";
const open = { errorClass: "circuit_open" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("IMAGE_CIRCUIT_COOLDOWN_MINUTES", "");
  for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) {
    vi.stubEnv(name, "");
  }
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function trip(model: string, run = withImageCircuit) {
  for (let i = 0; i < 3; i++) {
    await expect(run("orbitix", model, fail)).rejects.toMatchObject({ errorClass: "timeout" });
  }
}

it("backs off 5/10/20/30/60/60, isolates models and providers, and resets on success", async () => {
  const call = (f = pass) => withImageCircuit("orbitix", "backoff", f);
  await trip("backoff");
  await expect(withImageCircuit("openai", "backoff", pass)).resolves.toBe("image");
  await expect(withImageCircuit("orbitix", "other", pass)).resolves.toBe("image");
  for (const delay of [5, 10, 20, 30, 60, 60]) {
    vi.advanceTimersByTime(delay * minute - 1);
    await expect(call()).rejects.toMatchObject(open);
    vi.advanceTimersByTime(1);
    await expect(call(fail)).rejects.toMatchObject({ errorClass: "timeout" });
  }
  vi.advanceTimersByTime(60 * minute);
  await expect(call()).resolves.toBe("image");
  await trip("backoff");
  vi.advanceTimersByTime(5 * minute);
  await expect(call()).resolves.toBe("image");
});

it("ignores stale completions and replaces a lost probe after its lease", async () => {
  const call = (f = pass) => withImageCircuit("orbitix", "late", f);
  let release!: (value: string) => void;
  const slow = () => new Promise<string>(resolve => { release = resolve; });
  const late = call(slow);
  await trip("late");
  release("old");
  await late;
  await expect(call()).rejects.toMatchObject(open);
  vi.advanceTimersByTime(5 * minute);
  const lost = call(slow);
  await expect(call()).rejects.toMatchObject(open);
  vi.advanceTimersByTime(7 * minute);
  await expect(call(fail)).rejects.toMatchObject({ errorClass: "timeout" });
  release("old");
  await lost;
  await expect(call()).rejects.toMatchObject(open);
});

it("ignores moderation, bad parameters, auth, storage and pending jobs", async () => {
  for (const error of [
    imageResponseError(new Response("", { status: 400 }), { error: { message: "invalid size" } }),
    imageResponseError(new Response("", { status: 503 }), { error: { code: "content_policy_violation" } }),
    new GenerationProviderError("authentication"), new GenerationProviderError("storage_unavailable"),
    new GenerationProviderError("pending_result"),
  ]) {
    for (let i = 0; i < 4; i++) {
      await expect(withImageCircuit("magpie", "ignored", async () => { throw error; })).rejects.toBe(error);
    }
  }
  await expect(withImageCircuit("magpie", "ignored", pass)).resolves.toBe("image");
});

it("records only safe diagnostic identifiers", () => {
  expect(createGenerationLogPayload({ operation: "test", status: "failed",
    upstreamRequestId: "sk-abc123secret", failureCount: -1, cooldownMs: Infinity,
  })).toEqual({ operation: "test", status: "failed" });
});

it("admits only one probe across separate instances sharing a Redis CAS store", async () => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.invalid");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fake");
  let value = "";
  const commands: string[] = [];
  const redis = vi.fn(async (_url, options) => {
    const input = JSON.parse(options.body);
    function execute(args: string[]) {
      const [command, , , , expected, next] = args;
      commands.push(command);
      if (expected !== value) return { result: value };
      value = next;
      return { result: "OK" };
    }
    return Response.json(Array.isArray(input[0]) ? input.map(execute) : execute(input));
  });
  vi.stubGlobal("fetch", redis);
  vi.resetModules();
  const a = await import("@/lib/image-circuit");
  vi.resetModules();
  const b = await import("@/lib/image-circuit");
  await trip("shared", a.withImageCircuit);
  expect(JSON.parse(value).level).toBe(1);
  vi.advanceTimersByTime(5 * minute);
  const run = vi.fn(pass);
  const results = await Promise.allSettled([a, b].map(m => m.withImageCircuit("orbitix", "shared", run)));
  expect(commands.every(c => c.toLowerCase() === "eval")).toBe(true);
  expect(run).toHaveBeenCalledOnce();
  expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
  expect(JSON.parse(value).level).toBe(0);
  expect(console.warn).not.toHaveBeenCalledWith(expect.objectContaining({ status: "local_fallback" }));
});

it("uses local state during Redis outages without replaying successful requests", async () => {
  vi.stubEnv("KV_REST_API_URL", "https://example.invalid");
  vi.stubEnv("KV_REST_API_TOKEN", "fake");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network failure")));
  vi.resetModules();
  const { withImageCircuit: call } = await import("@/lib/image-circuit");
  const once = vi.fn(pass);
  await expect(call("orbitix", "outage", once)).resolves.toBe("image");
  expect(once).toHaveBeenCalledOnce();
  await trip("outage", call);
  await expect(call("orbitix", "outage", once)).rejects.toMatchObject(open);
  expect(once).toHaveBeenCalledOnce();
  expect(console.warn).toHaveBeenCalledWith(expect.objectContaining({ status: "local_fallback" }));
});

it("resets partial failures on success and permits a fresh probe after an inconclusive one", async () => {
  const call = (f = pass) => withImageCircuit("orbitix", "inconclusive", f);
  for (let i = 0; i < 2; i++) await expect(call(fail)).rejects.toMatchObject({ errorClass: "timeout" });
  await call();
  await trip("inconclusive");
  vi.advanceTimersByTime(5 * minute);
  const policy = imageResponseError(new Response("", { status: 400 }), "content_policy");
  await expect(call(async () => { throw policy; })).rejects.toBe(policy);
  await expect(call()).resolves.toBe("image");
});

it.each(["I can’t generate the image in this chat", "I can’t generate or edit the image in this chat",
  "目前无法在此聊天中直接生成图片"])("identifies unavailable image tools in %s", message => {
  expect(imageResponseError(new Response("", { status: 400 }), message).reason).toBe("image_unavailable");
});

it.each([
  ["5", [5, 5, 5]],
  ["2, 4", [2, 4, 4]],
  ["0,10", [5, 10]],
  ["10,5", [5, 10]],
  ["3,61", [5, 10]],
  ["3,bad", [5, 10]],
])("applies cooldown schedule %s or falls back to defaults", async (config, delays) => {
  vi.stubEnv("IMAGE_CIRCUIT_COOLDOWN_MINUTES", config);
  const model = "schedule-" + config;
  await trip(model);
  for (const delay of delays) {
    vi.advanceTimersByTime(delay * minute - 1);
    await expect(withImageCircuit("orbitix", model, pass)).rejects.toMatchObject(open);
    vi.advanceTimersByTime(1);
    await expect(withImageCircuit("orbitix", model, fail)).rejects.toMatchObject({ errorClass: "timeout" });
  }
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callMagpieHttpSingleModel } from "@/lib/magpie-image-mcp-server";
import { imageLogContext } from "@/lib/image-circuit";

const secret = "private-never-log";
const url = "https://private.invalid/" + secret;
const send = vi.fn();
const warn = vi.fn();
const run = (ms = 30000) => imageLogContext.run({story:"book-1", page:2, attempt:3}, () =>
  callMagpieHttpSingleModel({
    provider:"ai-first", url, token:secret, deadline:Date.now()+ms,
    arguments:{model:secret, prompt:secret, reference_images:["data:image/png;base64,"+secret]},
  })
);
const pending = () => Response.json({result:{_meta:{"usemagpie.ai/pending":secret}}});
const success = () => Response.json({result:{content:[{type:"image",data:"YWJj"}]}});
const events = () => warn.mock.calls.map(([event])=>event);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch",send.mockReset());
  vi.spyOn(console,"warn").mockImplementation(warn.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(JSON.stringify(events())).not.toMatch(/private-never-log|private\.invalid|Bearer|data:image/);
});

it.each([
  ["EAI_AGAIN","dns"], ["UND_ERR_CONNECT_TIMEOUT","connect_timeout"],
  ["ECONNRESET","disconnect"], ["ERR_TLS_CERT_ALTNAME_INVALID","tls"],
  ["UND_ERR_BODY_TIMEOUT","body_timeout"], ["ECONNREFUSED","connect"],
])("extracts nested %s and rethrows the exact original error", async (code, reason) => {
  const failure = Object.assign(new TypeError("fetch failed"), {
    cause: {errors:[{code:secret},{code,hostname:secret,message:url}]},
  });
  send.mockRejectedValueOnce(failure);
  await expect(run()).rejects.toBe(failure);
  expect(events()).toEqual([expect.objectContaining({
    operation:"illustration.gateway_error",stage:"submit",provider:"ai-first",
    networkCode:code,reason,story:"book-1",page:2,attempt:3,poll:0,remainingMs:30000,
  })]);
  expect(events()[0]).not.toHaveProperty("httpStatus");
  expect(send).toHaveBeenCalledOnce();
});

it("records headers and body failures separately, ignoring untrusted headers",async()=>{
  const res = new Response(null,{headers:{"cf-ray":secret}});
  const failure = Object.assign(new TypeError("terminated"),{cause:{code:"UND_ERR_SOCKET"}});
  vi.spyOn(res,"text").mockRejectedValue(failure);
  send.mockResolvedValueOnce(res);
  await expect(run()).rejects.toBe(failure);
  expect(events()[0]).toMatchObject({stage:"submit",httpStatus:200,headersMs:0,reason:"disconnect"});
  expect(events()[0]).not.toHaveProperty("cfRay");
});

it("correlates failed polls without replaying the paid submission",async()=>{
  send.mockResolvedValueOnce(pending())
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(secret,{status:503,headers:{"cf-ray":"abcdef1234567890-NRT"}}))
    .mockResolvedValueOnce(success());
  const check=expect(run()).resolves.toMatch(/^data:image/);
  await vi.advanceTimersByTimeAsync(4600);
  await check;
  expect(events()).toHaveLength(2);
  expect(events()[0]).toMatchObject({stage:"poll",poll:1,reason:"network",elapsedMs:1500});
  expect(events()[1]).toMatchObject({stage:"poll",poll:2,traceId:events()[0].traceId,
    httpStatus:503,cfRay:"abcdef1234567890-NRT",elapsedMs:3000});
  expect(send.mock.calls.map(([,init])=>JSON.parse(init.body).params.name))
    .toEqual(["generate_image","generation_result","generation_result","generation_result"]);
});

it("retains the download cause even when the caller receives pending_result",async()=>{
  send.mockResolvedValueOnce(pending()).mockResolvedValueOnce(Response.json({
    result:{_meta:{"usemagpie.ai/files":[{url:url+"?token="+secret}]}},
  })).mockRejectedValueOnce(new DOMException(secret,"TimeoutError"));
  const check=expect(run()).rejects.toMatchObject({errorClass:"pending_result"});
  await vi.advanceTimersByTimeAsync(1600);
  await check;
  expect(events()).toHaveLength(1);
  expect(events()[0]).toMatchObject({stage:"download",poll:1,reason:"timeout"});
  expect(events()[0]).not.toHaveProperty("httpStatus");
});
it("reports a spent polling deadline without another request",async()=>{
  send.mockResolvedValueOnce(pending());
  const check=expect(run(100)).rejects.toMatchObject({errorClass:"pending_result"});
  await vi.advanceTimersByTimeAsync(100);
  await check;
  expect(events()[0]).toMatchObject({stage:"poll_wait",remainingMs:0});
  expect(send).toHaveBeenCalledOnce();
});
it("keeps successful calls quiet and never replaces a failure with a logging error",async()=>{
  send.mockResolvedValueOnce(success());
  await expect(run()).resolves.toMatch(/^data:image/);
  expect(warn).not.toHaveBeenCalled();
  const original = new TypeError("fetch failed");
  warn.mockImplementationOnce(()=>{throw Error("logger unavailable")});
  send.mockRejectedValueOnce(original);
  await expect(run()).rejects.toBe(original);
});

it("classifies a runtime disconnect even without cause.code",async()=>{
  const error = new TypeError("Network connection lost: "+url);
  send.mockRejectedValueOnce(error);
  await expect(run()).rejects.toBe(error);
  expect(events()[0]).toMatchObject({reason:"disconnect",errorType:"TypeError"});
  expect(events()[0]).not.toHaveProperty("networkCode");
});

it("does not leak arbitrary error names, codes or upstream messages",async()=>{
  const error = Object.assign(new Error(secret),{code:secret,name:secret});
  send.mockRejectedValueOnce(error);
  await expect(run()).rejects.toBe(error);
  expect(events()[0]).toMatchObject({reason:"unknown"});
  expect(events()[0]).not.toHaveProperty("errorType");
  expect(events()[0]).not.toHaveProperty("networkCode");
});

it("keeps the HTTP status distinct from a verification error inside a 200 response",async()=>{
  send.mockResolvedValueOnce(Response.json({error:{code:428,message:secret}}));
  await expect(callMagpieHttpSingleModel({
    url, token:secret, arguments:{model:"mengmaai/example"}, deadline:Date.now()+20000,
  })).rejects.toMatchObject({httpStatus:428});
  expect(events()[0]).toMatchObject({reason:"verification_required",httpStatus:200});
});

it("limits repeated poll warnings but reports the deadline",async()=>{
  send.mockResolvedValueOnce(pending()).mockRejectedValue(new TypeError("fetch failed"));
  const check=expect(run(16600)).rejects.toMatchObject({errorClass:"pending_result"});
  await vi.advanceTimersByTimeAsync(16600);
  await check;
  expect(events().map(e=>e.poll)).toEqual([1,2,3,10,11]);
  expect(events().at(-1)).toMatchObject({stage:"poll_wait",remainingMs:0});
});

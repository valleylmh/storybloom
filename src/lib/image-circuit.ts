import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import { resolveRedisConfiguration } from "@/lib/redis-configuration";
import { classifyGenerationError, GenerationProviderError } from "@/lib/generation-error";
import { logGenerationEvent } from "@/lib/generation-observability";
import type { ImageProvider } from "@/types";

export const imageLogContext = new AsyncLocalStorage<{ story?: string; page?: number; attempt?: number }>();

const MINUTE = 60_000;
const DEFAULT_COOLDOWNS = [5, 10, 20, 30, 60];

function cooldownMinutes() {
  const raw = process.env.IMAGE_CIRCUIT_COOLDOWN_MINUTES?.trim();
  if (!raw) return DEFAULT_COOLDOWNS;
  const steps = raw.split(",").map(value => value.trim());
  if (!steps.every(value => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 60)) {
    return DEFAULT_COOLDOWNS;
  }
  const minutes = steps.map(Number);
  return minutes.every((value, i) => i === 0 || value >= minutes[i - 1])
    ? minutes : DEFAULT_COOLDOWNS;
}

// Covers one bounded provider call and its image download. A crashed worker
// must not leave a half-open circuit permanently locked.
const PROBE_LEASE = 7 * MINUTE;
const TTL = 24 * 60 * MINUTE;

type State = {
  epoch: string;
  failures: number;
  level: number;
  until: number;
  verificationRequired?: boolean;
};
const initial: State = { epoch: "", failures: 0, level: 0, until: 0 };
type Transition = (current: State) => State;

// Compare the exact serialized state on the primary. On conflict return the
// winning value and re-evaluate the transition, including the probe lease.
const COMPARE_AND_SET = `
local current = redis.call("GET", KEYS[1]) or ""
if current ~= ARGV[1] then return current end
if ARGV[2] ~= current then
  redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
end
return "OK"
`;

const cache = new Map<string, { value: string; expires: number }>();
let client: Redis | undefined;

function sharedStore() {
  const config = resolveRedisConfiguration();
  if (config.status === "invalid") throw new Error("Invalid Redis configuration");
  if (config.status === "missing") return null;
  return client ??= new Redis({
    url: config.url, token: config.token, retry: { retries: 0 },
    automaticDeserialization: false, signal: () => AbortSignal.timeout(1500),
  });
}

async function update(key: string, transition: Transition) {
  const cached = cache.get(key);
  let raw = cached && cached.expires > Date.now() ? cached.value : "";
  try {
    const redis = sharedStore();
    for (let i = 0; i < 8; i++) {
      const before: State = raw ? JSON.parse(raw) : initial;
      const after = transition(before);
      const next = before === after ? raw : JSON.stringify(after);
      if (redis) {
        const result = await redis.eval<[string, string, number], string>(COMPARE_AND_SET, [key], [raw, next, TTL]);
        if (result !== "OK") {
          raw = result;
          continue;
        }
      }
      if (next && (redis || next !== raw)) cache.set(key, { value: next, expires: Date.now() + TTL });
      else if (!next) cache.delete(key);
      return { before, after };
    }
  } catch {
    // Never retry a billable generation because a health write failed.
  }
  logGenerationEvent({ operation: "illustration.circuit", status: "local_fallback", errorClass: "storage_unavailable" }, "warn");
  const local = cache.get(key);
  const before: State = local && local.expires > Date.now() ? JSON.parse(local.value) : initial;
  const after = transition(before);
  if (before !== after) cache.set(key, { value: JSON.stringify(after), expires: Date.now() + TTL });
  return { before, after };
}

export class ImageResponseError extends GenerationProviderError {
  constructor(
    readonly httpStatus: number,
    readonly upstreamRequestId: string | undefined,
    readonly reason: string,
  ) {
    super(httpStatus === 429 ? "rate_limit"
      : httpStatus === 401 || httpStatus === 403 ? "authentication"
      : httpStatus === 404 ? "not_found"
      : httpStatus === 409 ? "conflict"
      : httpStatus >= 500 ? "upstream_5xx"
      : httpStatus >= 400 ? "upstream_4xx" : "invalid_response");
  }
}

// Check only error envelopes. A number in a prompt, identifier or image size
// must never trip the account verification circuit.
export function isVerificationResponse(message: string) {
  return /\b428\s+Precondition Required\b|(?:mengmaai(?:\.pro)?\s*[:：]|HTTP(?:\/\d(?:\.\d)?)?|status(?:_code)?\s*[:=])\s*428\b|使用前需要完成随机验证/i.test(message.slice(0, 4096));
}

function detectReason(message: string) {
  if (/content[_ -]?policy|safety|moderation|nsfw|prohibited|content[_ -]?filter|审核|违规|安全策略|敏感内容|违反.{0,6}政策/i.test(message)) return "content_policy";
  if (/(?:无法|不能|不支持|没有能力).{0,24}(?:生成|编辑|绘制)(?:或编辑)?(?:图片|图像)|(?:can['’]t|cannot|unable to) (?:directly )?(?:generate|create|edit)(?: or edit)? (?:(?:an?|the) )?images? in this (?:chat|conversation)/i.test(message)) return "image_unavailable";
}

export async function readImageResponse(response: Response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 4096);
  }
}

export function imageResponseError(response: Response, body: unknown) {
  // Inspect only known text fields. Never pass provider text to the logger.
  const data = body as { error?: { code?: string; message?: string } | string; message?: string;
    request_id?: string; requestId?: string; code?: string; choices?: { message?: { content?: string } }[] } | null;
  const message = [typeof body === "string" ? body : undefined, data?.message, data?.code,
    ...(typeof data?.error === "string" ? [data.error] : [data?.error?.code, data?.error?.message]),
    data?.choices?.[0]?.message?.content].filter(x => typeof x === "string").join(" ").slice(0, 4096);
  const id = response.headers.get("x-request-id") || response.headers.get("x-oneapi-request-id")
    || data?.request_id || data?.requestId || message.match(/request id:\s*([\w-]+)/i)?.[1];
  const reason = isVerificationResponse(message) ? "verification_required" : detectReason(message) ?? (response.status === 400 || response.status === 422
    ? "bad_request" : response.ok ? "missing_image" : "http_error");
  return new ImageResponseError(response.status, id, reason);
}

export class ImageCircuitOpen extends GenerationProviderError {
  constructor() { super("circuit_open", "Image channel temporarily unavailable."); }
}

export async function withImageCircuit<T>(
  provider: ImageProvider,
  model: string,
  run: () => Promise<T>,
  onOpen?: () => void,
): Promise<T> {
  const environment = process.env.VERCEL_ENV || process.env.NODE_ENV;
  const modelId = createHash("sha256").update(model).digest("hex");
  const key = `storybloom:image-circuit:v1:${environment}:${provider}:${modelId}`;
  const tags = { ...imageLogContext.getStore(), provider, model, operation: "illustration.circuit" };
  const lease = randomUUID();
  const { after: ticket } = await update(key, state =>
    state.level && state.until <= Date.now()
      ? { ...state, epoch: lease, until: Date.now() + PROBE_LEASE }
      : state);
  const probe = ticket.epoch === lease;
  if (ticket.level && !probe) {
    logGenerationEvent({ ...tags, status: "skipped", cooldownMs: Math.max(0, ticket.until - Date.now()) });
    throw new ImageCircuitOpen();
  }
  if (probe) logGenerationEvent({ ...tags, status: "probe" });

  async function settle(outcome: "success" | "failure" | "ignore" | "verification") {
    if (outcome === "ignore" && !probe) return;
    const { before, after } = await update(key, state => {
      // Late completions from before an opening or an expired probe are inert.
      if (state.epoch !== ticket.epoch) return state;
      if (outcome === "verification") {
        // One real request after cooldown owns the existing shared probe lease.
        // Repeated 428s keep a fixed delay and do not create another alert.
        return { epoch: randomUUID(), level: 1, failures: state.failures + 1,
          verificationRequired: true, until: Date.now() + cooldownMinutes()[0] * MINUTE };
      }
      if (outcome === "ignore") return { ...state, until: 0 };
      if (outcome === "success") return state.level || state.failures ? { ...initial, epoch: state.epoch } : state;
      const failures = state.failures + 1;
      if (failures < 3) return { ...state, failures };
      const cooldowns = cooldownMinutes();
      const level = Math.min(state.level + 1, cooldowns.length);
      return { failures, level, epoch: randomUUID(), until: Date.now() + cooldowns[level - 1] * MINUTE };
    });
    if (after.level && (outcome === "failure" || outcome === "verification")) onOpen?.();
    if (before === after) return;
    logGenerationEvent({
      ...tags, status: outcome === "verification"
        ? before.verificationRequired ? "verification_pending" : "verification_required"
        : outcome === "ignore" ? "probe_inconclusive"
        : after.level ? "opened" : after.failures ? "failure" : "reset",
      failureCount: after.failures, cooldownMs: Math.max(0, after.until - Date.now()),
    }, after.level ? "warn" : "info");
  }

  let result: T;
  try {
    result = await run();
  } catch (error) {
    const errorClass = classifyGenerationError(error);
    const http = error instanceof ImageResponseError ? error : undefined;
    const message = error instanceof Error ? error.message : "";
    const verification = provider === "mengmaai" &&
      (http?.httpStatus === 428 || http?.reason === "verification_required" || isVerificationResponse(message));
    const reason = verification ? "verification_required" : http?.reason ?? detectReason(message);
    const count = !["pending_result", "authentication", "configuration", "storage_unavailable"].includes(errorClass)
      && reason !== "content_policy" && (reason === "image_unavailable" ||
        ["timeout", "network", "rate_limit", "upstream_5xx", "invalid_response"].includes(errorClass));
    logGenerationEvent({
      ...tags, operation: "illustration.channel_error", status: reason ?? errorClass,
      httpStatus: verification ? 428 : http?.httpStatus,
      upstreamRequestId: verification ? undefined : http?.upstreamRequestId,
      errorClass: verification ? "upstream_4xx" : errorClass,
    }, "warn");
    if (verification) {
      await settle("verification");
      throw new ImageResponseError(428, undefined, "verification_required");
    }
    await settle(count ? "failure" : "ignore");
    throw error;
  }
  await settle("success");
  return result;
}

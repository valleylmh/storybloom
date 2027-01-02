import "server-only";
import { imageGatewayLog } from "./image-gateway-log";
import { imageModel, imageOptions, magpieEndpoint } from "./ai/config";

import { readImageResponse, imageResponseError, ImageResponseError, isVerificationResponse, withImageCircuit } from "@/lib/image-circuit";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { classifyGenerationError, GenerationProviderError } from "@/lib/generation-error";

export type MagpieReferenceInput = {
  dataUri: string;
  label?: string;
};

type MagpieToolResult = {
  isError?: boolean;
  _meta?: {
    "usemagpie.ai/pending"?: string;
    "usemagpie.ai/files"?: Array<{ url?: string }>;
  };
  content?: Array<{
    type?: string;
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
};

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: number | string;
  result?: MagpieToolResult;
  error?: { code?: number; message?: string };
};

const DEFAULT_MAGPIE_MCP_ARGS = ["mcp", "image"];
const DEFAULT_MAGPIE_IMAGE_SIZE = "1024x1024";
const DEFAULT_MAGPIE_TIMEOUT_MS = 180_000;
const MAGPIE_POLL_INTERVAL_MS = 1_500;

// Once the provider accepts a job, lost status responses must never replay
// generate_image. Keep this distinct from a retryable transport timeout.
function unresolvedJob() {
  return new GenerationProviderError("pending_result", "Magpie job result not confirmed.");
}

async function waitForPoll(deadline: number) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw unresolvedJob();
  await sleep(Math.min(MAGPIE_POLL_INTERVAL_MS, remaining));
  if (Date.now() >= deadline) throw unresolvedJob();
}

let rpcSeq = 0;

function parseMagpieModels(): string[] {
  const multi = imageModel("magpie") || process.env.MAGPIE_IMAGE_MODELS?.trim();
  if (multi) {
    return multi
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  const single = process.env.MAGPIE_IMAGE_MODEL?.trim();
  if (single) return [single];
  return ["default"];
}

export function getMagpieMcpConfig() {
  const url =
    magpieEndpoint() ||
    process.env.MAGPIE_MCP_URL?.trim() ||
    null;
  const token =
    process.env.MAGPIE_IMAGE_GATEWAY_KEY?.trim() ||
    process.env.MAGPIE_MCP_TOKEN?.trim() ||
    null;
  const command = process.env.MAGPIE_MCP_COMMAND?.trim() || null;
  const rawArgs = process.env.MAGPIE_MCP_ARGS?.trim();
  const args = rawArgs ? rawArgs.split(/\s+/).filter(Boolean) : DEFAULT_MAGPIE_MCP_ARGS;
  return {
    url,
    token,
    command,
    args,
    models: parseMagpieModels(),
    size: imageOptions().magpie?.size || process.env.MAGPIE_IMAGE_SIZE?.trim() || DEFAULT_MAGPIE_IMAGE_SIZE,
    resolution: imageOptions().magpie?.resolution || process.env.MAGPIE_IMAGE_RESOLUTION?.trim() || "1K",
    quality: imageOptions().magpie?.quality || process.env.MAGPIE_IMAGE_QUALITY?.trim() || undefined,
  };
}

export function hasMagpieImageConfig() {
  const cfg = getMagpieMcpConfig();
  return Boolean(cfg.url || cfg.command);
}

export function getMagpieImageModelLabel() {
  const models = parseMagpieModels();
  return models[0] && models[0] !== "default" ? models[0] : "magpie-mcp";
}

function parseDataUri(dataUri: string): { mimeType: string; bytes: Buffer; ext: string } {
  const match = dataUri.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new GenerationProviderError("invalid_response", "Invalid reference image data URI.");
  }
  const mimeType = match[1].toLowerCase();
  const ext = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  return { mimeType, bytes: Buffer.from(match[2], "base64"), ext };
}

function mimeFromPath(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return "image/png";
}

function extractTextFromResult(result: MagpieToolResult | null | undefined): string {
  return (result?.content || [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!)
    .join("\n")
    .trim();
}

function extractInlineImageFromResult(result: MagpieToolResult | null | undefined): string | null {
  for (const block of result?.content || []) {
    if (block.type === "image" && typeof block.data === "string" && block.data.trim()) {
      const mime = block.mimeType?.trim()?.startsWith("image/")
        ? block.mimeType.trim()
        : "image/png";
      return `data:${mime};base64,${block.data.trim()}`;
    }
  }
  const text = extractTextFromResult(result);
  const dataUriMatch = text.match(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/i);
  return dataUriMatch?.[0] ?? null;
}

function extractPendingId(result: MagpieToolResult | null | undefined): string | null {
  const metaPending = result?._meta?.["usemagpie.ai/pending"];
  if (typeof metaPending === "string" && metaPending.trim()) {
    return metaPending.trim();
  }
  const text = extractTextFromResult(result);
  try {
    const parsed = JSON.parse(text) as { id?: unknown };
    if (typeof parsed.id === "string" && parsed.id.trim()) {
      return parsed.id.trim();
    }
  } catch {
    // Plain text fallback.
  }
  const match =
    text.match(/(?:generation_result|pending|still\s+being\s+made|wait\s+on)[\s\S]{0,120}?\b([a-z0-9_-]{8,80})\b/i) ||
    text.match(/\bid["'\s:=]+([a-z0-9_-]{8,80})\b/i);
  return match?.[1] ?? null;
}

function extractSavedFilePath(text: string, expectedPath: string): string | null {
  try {
    const parsed = JSON.parse(text) as { path?: unknown; paths?: unknown };
    if (typeof parsed.path === "string" && parsed.path.trim()) return parsed.path.trim();
    if (Array.isArray(parsed.paths) && typeof parsed.paths[0] === "string") {
      return parsed.paths[0].trim();
    }
  } catch {
    // Plain text response.
  }
  if (text.includes(expectedPath)) return expectedPath;
  const match = text.match(/(\/[^\s"'<>]+?\.(?:png|jpe?g|webp))/i);
  return match?.[1] ?? null;
}

function resolveMagpieFileUrl(rawUrl: string, baseEndpoint: string) {
  const base = new URL(baseEndpoint);
  const resolved = new URL(rawUrl, base);
  return `${base.origin}${resolved.pathname}${resolved.search}`;
}

function isContentPolicyMessage(message: string) {
  return /content[_\s-]?policy|safety|moderation|nsfw|prohibited|rejected/i.test(message);
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseHttpMcpResponse(response: Response): Promise<JsonRpcResponse> {
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();
  if (contentType.includes("text/event-stream")) {
    const lines = raw.split(/\r?\n/);
    let lastJson: JsonRpcResponse | null = null;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const chunk = line.slice(5).trim();
      if (!chunk || chunk === "[DONE]") continue;
      try {
        lastJson = JSON.parse(chunk) as JsonRpcResponse;
      } catch {
        // Ignore non-JSON SSE heartbeat frames.
      }
    }
    if (!lastJson) throw new GenerationProviderError("invalid_response");
    return lastJson;
  }
  try {
    return JSON.parse(raw) as JsonRpcResponse;
  } catch {
    throw new GenerationProviderError("invalid_response");
  }
}

export async function callMagpieHttpSingleModel(input: {
  provider?: string;
  url: string;
  token: string | null;
  arguments: Record<string, unknown>;
  deadline: number;
}): Promise<string> {
  const mengmaai = String(input.arguments.model).startsWith("mengmaai/");
  const trace = imageGatewayLog(input.provider ?? "magpie", input.deadline);
  const baseHeaders: Record<string, string> = {
    "User-Agent": "StoryBloom/1.0",
    ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
  };

  const rpc = async (method: string, params: Record<string, unknown>) => {
    const remaining = Math.max(1, input.deadline - Date.now());
    const id = `sb-${Date.now()}-${++rpcSeq}`;
    const response = await fetch(input.url, {
      method: "POST", redirect: "manual",
      headers: {
        ...baseHeaders,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(remaining),
    });
    trace.received(response);
    if (!response.ok) {
      throw imageResponseError(response, await readImageResponse(response));
    }
    const parsed = await parseHttpMcpResponse(response);
    if (mengmaai && (parsed.error?.code === 428 || isVerificationResponse(parsed.error?.message || "") ||
        isVerificationResponse(extractTextFromResult(parsed.result)))) {
      throw new ImageResponseError(428, undefined, "verification_required");
    }
    if (parsed.error) {
      throw new GenerationProviderError(parsed.error.code === -32602 ? "upstream_4xx" : "upstream_5xx", parsed.error.message);
    }
    if (!parsed.result) {
      throw new GenerationProviderError("invalid_response");
    }
    return parsed.result;
  };

  const resolveToolResult = async (result: MagpieToolResult): Promise<{ dataUri?: string; pendingId?: string }> => {
    const pendingId = extractPendingId(result);
    if (pendingId && !result.isError && !extractInlineImageFromResult(result) && !result._meta?.["usemagpie.ai/files"]?.[0]?.url) {
      return { pendingId };
    }
    if (result.isError) {
      throw new GenerationProviderError("upstream_5xx", extractTextFromResult(result) || "magpie generation failed");
    }
    const inline = extractInlineImageFromResult(result);
    if (inline) return { dataUri: inline };

    const fileUrl = result._meta?.["usemagpie.ai/files"]?.[0]?.url;
    if (typeof fileUrl === "string" && fileUrl.trim()) {
      trace.begin("download");
      const targetUrl = resolveMagpieFileUrl(fileUrl.trim(), input.url);
      const fileRes = await fetch(targetUrl, {
        method: "GET", redirect: "manual",
        headers: baseHeaders,
        signal: AbortSignal.timeout(Math.max(1, input.deadline - Date.now())),
      });
      trace.received(fileRes);
      if (!fileRes.ok) {
        throw new GenerationProviderError("upstream_5xx", `Magpie file download HTTP ${fileRes.status}`);
      }
      const headerType = fileRes.headers.get("content-type")?.split(";")[0]?.trim() || "";
      const contentType = headerType.startsWith("image/") ? headerType : "image/png";
      const bytes = Buffer.from(await fileRes.arrayBuffer());
      if (bytes.length === 0) throw new GenerationProviderError("invalid_response");
      return { dataUri: `data:${contentType};base64,${bytes.toString("base64")}` };
    }

    const text = extractTextFromResult(result);
    const httpUrlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
    if (httpUrlMatch?.[0]) {
      trace.begin("download");
      const targetUrl = resolveMagpieFileUrl(httpUrlMatch[0], input.url);
      const fileRes = await fetch(targetUrl, {
        method: "GET", redirect: "manual",
        headers: baseHeaders,
        signal: AbortSignal.timeout(Math.max(1, input.deadline - Date.now())),
      });
      trace.received(fileRes);
      if (fileRes.ok) {
        const headerType = fileRes.headers.get("content-type")?.split(";")[0]?.trim() || "";
        const contentType = headerType.startsWith("image/") ? headerType : "image/png";
        const bytes = Buffer.from(await fileRes.arrayBuffer());
        if (bytes.length > 0) {
          return { dataUri: `data:${contentType};base64,${bytes.toString("base64")}` };
        }
      }
      // A text link can be provisional. Preserve polling but record the failed read.
      if (pendingId) trace.failure(new GenerationProviderError("invalid_response"));
    }

    if (pendingId) return { pendingId };
    if (isContentPolicyMessage(text)) throw new GenerationProviderError("upstream_4xx", "content_policy");
    throw new GenerationProviderError("invalid_response", "Magpie MCP completed without an image.");
  };

  let current = await trace.observe(async () => resolveToolResult(
    await rpc("tools/call", { name: "generate_image", arguments: input.arguments }),
  ));
  if (current.dataUri) return current.dataUri;

  let pendingId = current.pendingId;
  while (pendingId) {
    trace.begin("poll_wait");
    await trace.observe(() => waitForPoll(input.deadline));
    trace.begin("poll");
    let polled: MagpieToolResult;
    try {
      polled = await rpc("tools/call", {
        name: "generation_result", arguments: { id: pendingId },
      });
    } catch (error) {
      trace.failure(error);
      if (mengmaai && error instanceof ImageResponseError &&
          (error.httpStatus === 428 || error.reason === "verification_required")) throw error;
      const kind = classifyGenerationError(error);
      if (isContentPolicyMessage(error instanceof Error ? error.message : "")) throw error;
      if (!["network", "timeout", "rate_limit", "upstream_5xx"].includes(kind)) throw unresolvedJob();
      // Retry only the read for this job, within the original deadline.
      continue;
    }
    if (polled.isError) {
      const error = new GenerationProviderError("upstream_5xx", extractTextFromResult(polled));
      trace.failure(error);
      throw error;
    }
    current = await trace.observe(() => resolveToolResult(polled)).catch(() => { throw unresolvedJob(); });
    if (current.dataUri) return current.dataUri;
    pendingId = current.pendingId ?? pendingId;
  }
  throw unresolvedJob();
}

async function callMagpieStdioSingleModel(input: {
  command: string;
  args: string[];
  arguments: Record<string, unknown>;
  expectedOutputPath: string;
  deadline: number;
}): Promise<string> {
  const child = spawn(input.command, input.args, {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const pending = new Map<
    number,
    { resolve: (value: JsonRpcResponse) => void; reject: (error: Error) => void }
  >();
  let stdoutBuffer = "";
  let stderrText = "";
  let nextId = 1;
  let exited = false;

  const failAll = (error: Error) => {
    for (const [, waiter] of pending) {
      waiter.reject(error);
    }
    pending.clear();
  };

  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBuffer += chunk.toString("utf8");
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const msg = JSON.parse(trimmed) as JsonRpcResponse;
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          const waiter = pending.get(msg.id)!;
          pending.delete(msg.id);
          waiter.resolve(msg);
        }
      } catch {
        // Ignore non-JSON lines.
      }
    }
  });

  child.stderr.on("data", (chunk: Buffer) => {
    stderrText = `${stderrText}${chunk.toString("utf8")}`.slice(-1000);
  });

  child.on("error", (err) => {
    exited = true;
    failAll(new GenerationProviderError("configuration", err.message));
  });

  child.on("exit", (code) => {
    exited = true;
    if (pending.size > 0) {
      failAll(
        new GenerationProviderError(
          "upstream_5xx",
          `Magpie MCP exited early (${code ?? "signal"}): ${stderrText.trim()}`,
        ),
      );
    }
  });

  const rpc = (method: string, params?: Record<string, unknown>) =>
    new Promise<JsonRpcResponse>((resolve, reject) => {
      if (exited) {
        reject(new GenerationProviderError("upstream_5xx", "Magpie MCP process exited."));
        return;
      }
      const remaining = Math.max(1, input.deadline - Date.now());
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new GenerationProviderError("timeout", "Magpie MCP request timed out."));
      }, remaining);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`,
      );
    });

  try {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "storybloom", version: "1.0.0" },
    });
    if (init.error) {
      throw new GenerationProviderError("configuration", init.error.message);
    }
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );

    let callRes = await rpc("tools/call", {
      name: "generate_image",
      arguments: input.arguments,
    });

    for (;;) {
      if (String(input.arguments.model).startsWith("mengmaai/") &&
          (callRes.error?.code === 428 || isVerificationResponse(callRes.error?.message || extractTextFromResult(callRes.result)))) {
        throw new ImageResponseError(428, undefined, "verification_required");
      }
      if (callRes.error || callRes.result?.isError) {
        const message = callRes.error?.message || extractTextFromResult(callRes.result);
        throw new GenerationProviderError(callRes.error?.code === -32602 ? "upstream_4xx" : "upstream_5xx", message);
      }
      const inline = extractInlineImageFromResult(callRes.result);
      if (inline) return inline;

      const text = extractTextFromResult(callRes.result);
      const savedPath = extractSavedFilePath(text, input.expectedOutputPath);
      if (savedPath) {
        try {
          const bytes = await fs.readFile(savedPath);
          if (bytes.length > 0) {
            return `data:${mimeFromPath(savedPath)};base64,${bytes.toString("base64")}`;
          }
        } catch {
          // File may not exist yet while pending.
        }
      }

      const pendingId = extractPendingId(callRes.result);
      if (!pendingId) break;
      await waitForPoll(input.deadline);
      callRes = await rpc("tools/call", {
        name: "generation_result",
        arguments: { id: pendingId },
      }).catch(() => { throw unresolvedJob(); });
    }

    try {
      const bytes = await fs.readFile(input.expectedOutputPath);
      if (bytes.length > 0) {
        return `data:${mimeFromPath(input.expectedOutputPath)};base64,${bytes.toString("base64")}`;
      }
    } catch {
      // No file written.
    }

    throw new GenerationProviderError("invalid_response", "Magpie MCP did not produce an image.");
  } finally {
    if (!exited) {
      child.stdin.end();
      child.kill();
    }
  }
}

export type MagpieRoute = "magpie" | "mengmaai" | "lupi";

export function magpieRouteModel(provider: MagpieRoute) {
  const configured = imageModel(provider);
  if (configured) return configured;
  if (provider === "mengmaai") return "mengmaai/gpt-image-2.6-flare";
  if (provider === "lupi") return "image-mlgb7/image-2.6";
  return getMagpieImageModelLabel();
}

export async function requestMagpieMcpImage(input: {
  route?: MagpieRoute;
  size?: string;
  prompt: string;
  references?: MagpieReferenceInput[];
  timeoutMs?: number;
}): Promise<string> {
  const cfg = getMagpieMcpConfig();
  if (!cfg.url && !cfg.command) {
    throw new GenerationProviderError("configuration");
  }
  const settings = imageOptions();
  const timeoutMs = input.timeoutMs ?? settings[input.route ?? "magpie"]?.timeoutMs ??
    settings.magpie?.timeoutMs ?? DEFAULT_MAGPIE_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const references = input.references ?? [];

  let lastError: unknown = null;
  const route = input.route ?? "magpie";
  // Explicit relay routes have their own circuit and never silently run
  // the default Magpie model. The caller controls cross-provider fallback.
  const models = route === "magpie" ? cfg.models : [magpieRouteModel(route)];
  for (const modelCandidate of models) {
    const modelArg =
      modelCandidate && modelCandidate.toLowerCase() !== "default"
        ? { model: modelCandidate }
        : {};
    try {
      const model = modelArg.model || "magpie-mcp";
      const circuitRoute = model.startsWith("mengmaai/") ? "mengmaai" : route;
      return await withImageCircuit(circuitRoute, model, async () => {
        if (cfg.url) {
          const args: Record<string, unknown> = {
            prompt: input.prompt,
            size: input.size ?? cfg.size,
            resolution: cfg.resolution,
            n: 1,
            ...modelArg,
            ...(cfg.quality ? { quality: cfg.quality } : {}),
            ...(references.length > 0
              ? { reference_images: references.map((ref) => ref.dataUri) }
              : {}),
          };
          return await callMagpieHttpSingleModel({
            provider: circuitRoute,
            url: cfg.url,
            token: cfg.token,
            arguments: args,
            deadline,
          });
        }

        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "storybloom-magpie-"));
        try {
          const refPaths: string[] = [];
          for (let i = 0; i < references.length; i++) {
            const parsed = parseDataUri(references[i].dataUri);
            const refPath = path.join(tempDir, `ref-${i + 1}.${parsed.ext}`);
            await fs.writeFile(refPath, parsed.bytes);
            refPaths.push(refPath);
          }
          const outputPath = path.join(tempDir, "output.png");
          const args: Record<string, unknown> = {
            prompt: input.prompt,
            path: outputPath,
            size: input.size ?? cfg.size,
            resolution: cfg.resolution,
            n: 1,
            ...modelArg,
            ...(cfg.quality ? { quality: cfg.quality } : {}),
            ...(refPaths.length > 0 ? { reference_images: refPaths } : {}),
          };
          return await callMagpieStdioSingleModel({
            command: cfg.command!,
            args: cfg.args,
            arguments: args,
            expectedOutputPath: outputPath,
            deadline,
          });
        } finally {
          await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
        }
      });
    } catch (error) {
      lastError = error;
      const kind = classifyGenerationError(error);
      if (kind === "pending_result") throw error;
      if (kind === "timeout" || kind === "network") throw unresolvedJob();
      const message = error instanceof Error ? error.message : String(error);
      if (isContentPolicyMessage(message) || (error instanceof ImageResponseError && error.reason === "content_policy")) {
        throw error;
      }
      if (Date.now() >= deadline) break;
    }
  }

  throw lastError instanceof GenerationProviderError
    ? lastError
    : new GenerationProviderError("upstream_5xx", lastError instanceof Error ? lastError.message : undefined);
}

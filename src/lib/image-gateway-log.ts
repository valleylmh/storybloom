import "server-only";
import { randomUUID } from "node:crypto";
import { imageLogContext, ImageResponseError } from "./image-circuit";
import { classifyGenerationError, createGenerationLogPayload, GenerationProviderError } from "./generation-observability";

// Never emit an arbitrary exception code, message, URL, header or upstream job ID.
const causes = new Map<string, string>([
  ["ENOTFOUND", "dns"], ["EAI_AGAIN", "dns"], ["EAI_FAIL", "dns"],
  ["ECONNREFUSED", "connect"], ["ENETUNREACH", "connect"], ["EHOSTUNREACH", "connect"],
  ["UND_ERR_CONNECT_TIMEOUT", "connect_timeout"], ["ETIMEDOUT", "timeout"],
  ["UND_ERR_HEADERS_TIMEOUT", "headers_timeout"], ["UND_ERR_BODY_TIMEOUT", "body_timeout"],
  ["ECONNRESET", "disconnect"], ["EPIPE", "disconnect"], ["UND_ERR_SOCKET", "disconnect"],
  ["CERT_HAS_EXPIRED", "tls"], ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "tls"], ["ERR_SSL_WRONG_VERSION_NUMBER", "tls"],
  ["ABORT_ERR", "aborted"], ["UND_ERR_ABORTED", "aborted"],
]);

function transportCause(error: unknown) {
  // Node fetch often wraps a system error in TypeError.cause or AggregateError.
  const queue = [error];
  for (let i = 0; i < queue.length && i < 12; i++) {
    const item = queue[i];
    if (!item || typeof item !== "object") continue;
    const {code, cause, errors} = item as {code?: unknown; cause?: unknown; errors?: unknown};
    if (typeof code === "string" && causes.has(code)) {
      return { networkCode: code, reason: causes.get(code) };
    }
    if (cause) queue.push(cause);
    if (Array.isArray(errors)) queue.push(...errors.slice(0, 6));
  }
  // Some runtimes expose only a fetch exception message. Never inspect
  // provider error text here or copy the matched substring into the event.
  if (error instanceof Error && !(error instanceof GenerationProviderError)) {
    if (error.name === "AbortError") return { reason: "aborted" };
    if (error.name === "TimeoutError") return { reason: "timeout" };
    const message = error.message.slice(0, 256);
    if (/dns lookup failed|could not resolve host|name resolution failed/i.test(message)) return {reason:"dns"};
    if (/connection (?:timed out|timeout)|connect timeout/i.test(message)) return {reason:"connect_timeout"};
    if (/connection (?:reset|closed)|network connection lost|socket hang up/i.test(message)) return {reason:"disconnect"};
    if (/tls handshake|certificate verification/i.test(message)) return {reason:"tls"};
  }
  return { reason: classifyGenerationError(error) };
}

type Stage = "submit" | "poll" | "download" | "poll_wait";

// One instance per gateway call, including all polls. No shared mutable request state.
export function imageGatewayLog(provider: string, deadline: number) {
  const start = Date.now();
  let stage: Stage = "submit";
  let since = start;
  let httpStatus: number | undefined;
  let cfRay: string | undefined;
  let headersMs: number | undefined;
  let traceId: string | undefined;
  let poll = 0;
  let failures = 0;

  function begin(next: Stage) {
    stage = next;
    since = Date.now();
    httpStatus = undefined;
    cfRay = undefined;
    headersMs = undefined;
    if (next === "poll") poll++;
  }

  function failure(error: unknown) {
    try {
      failures++;
      // A long outage may generate many identical read failures. Keep the
      // first few, then periodic samples and the terminal deadline event.
      if (stage === "poll" && failures > 3 && failures % 10 !== 0 &&
          ["network", "timeout", "rate_limit", "upstream_5xx"].includes(classifyGenerationError(error))) return;
      const now = Date.now();
      const cause = transportCause(error);
      const http = error instanceof ImageResponseError ? error : undefined;
      const errorType = error instanceof Error && ["Error", "TypeError", "AbortError", "TimeoutError", "GenerationProviderError"].includes(error.name)
        ? error.name : undefined;
      traceId ??= randomUUID();
      console.warn({
        ...createGenerationLogPayload({
          ...imageLogContext.getStore(), provider, operation: "illustration.gateway_error",
          status: "failed", duration: now - since, failureCount: failures,
          httpStatus, errorClass: classifyGenerationError(error),
        }),
        ...(errorType ? {errorType} : {}),
        traceId, stage, poll, elapsedMs: Math.max(0, now - start),
        remainingMs: Math.max(0, deadline - now),
        ...(headersMs !== undefined ? {headersMs} : {}),
        ...(cfRay ? {cfRay} : {}),
        ...cause,
        ...(http?.reason === "verification_required" ? {reason: "verification_required"} : {}),
      });
    } catch {
      // Diagnostics must never alter retry, billing or circuit-breaker behavior.
    }
  }

  return {
    begin, failure,
    async observe<T>(work: () => Promise<T>) {
      try {
        return await work();
      } catch (error) {
        failure(error);
        throw error;
      }
    },
    received(value: Response) {
      headersMs = Math.max(0, Date.now() - since);
      httpStatus = value.status;
      try {
        const ray = value.headers.get("cf-ray");
        if (ray && /^[a-f0-9]{16}-[A-Z]{3}$/i.test(ray)) cfRay = ray;
      } catch { /* Header metadata is optional. */ }
    },
  };
}

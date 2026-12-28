import "server-only";

// workerd rejects redirect: "error" before sending the request. Never follow a
// redirect with an API key, story text or an authorized voice sample.
export async function postMimoAudio(endpoint: string, key: string, body: string, timeoutMs: number) {
  return fetch(endpoint, {
    method: "POST",
    headers: { "api-key": key, "Content-Type": "application/json" },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
    body,
  });
}

type Reason = "config" | "sample" | "sample_storage" | "sample_changed" | "network" |
  "timeout" | "redirect" | "upstream_http" | "invalid_json" | "incomplete" | "invalid_audio";

export class MimoAudioFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: Reason,
    readonly upstreamStatus?: number,
  ) {
    super(message);
  }
}

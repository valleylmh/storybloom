type Env = { MONITOR: { observe(path: string, ip: string): Promise<void> } };

// Preserve the original R2 response, including CORS, Range and cache headers.
export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(task: Promise<void>): void }) {
    const response = await fetch(request);
    const ip = request.headers.get("cf-connecting-ip");
    const path = new URL(request.url).pathname;
    if (ip && request.method === "GET" && [200, 206].includes(response.status) &&
        /\.(mp3|webp|png|jpe?g|avif)$/i.test(path) && !/\/(1|cover)\.[^.]+$/i.test(path)) {
      ctx.waitUntil(Promise.resolve().then(() => env.MONITOR.observe(path, ip))
        .catch(() => console.warn("[library] media monitor unavailable")));
    }
    return response;
  },
};

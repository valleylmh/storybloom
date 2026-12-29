import { guardMedia, mediaCandidate } from "../../src/lib/library/media-protection";

type Env = { MONITOR: { check(path: string, ip: string): Promise<number> } };

export default {
  async fetch(request: Request, env: Env) {
    const media = mediaCandidate(request);
    if (media) {
      const blocked = await guardMedia(() => env.MONITOR.check(media.path, media.ip));
      if (blocked) return blocked;
    }
    return fetch(request);
  },
};

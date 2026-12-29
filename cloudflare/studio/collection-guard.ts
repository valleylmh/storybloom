import { DurableObject } from "cloudflare:workers";
import { admit, emptyState, HOUR, prune, type Access, type WindowState } from "../../src/lib/library/collection-window";

export class CollectionGuard extends DurableObject {
  async check(event: Access) {
    // Synchronous KV operations before the first await serialize concurrent admissions.
    const storage = this.ctx.storage;
    const existing = storage.kv.get<WindowState>("window");
    const state = existing ?? emptyState();
    const now = Date.now();
    const result = admit(state, event, now);
    if (result.changed) storage.kv.put("window", state);
    if (!existing) await storage.setAlarm(now + HOUR);
    return result;
  }

  async alarm() {
    const storage = this.ctx.storage;
    const state = storage.kv.get<WindowState>("window");
    const now = Date.now();
    if (state && prune(state, now)) {
      storage.kv.put("window", state);
      await storage.setAlarm(now + HOUR);
    } else {
      storage.kv.delete("window");
    }
  }
}

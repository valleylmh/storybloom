import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// Workers bindings belong to a single fetch or queue invocation.
export interface StoryAssetBucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, bytes: Uint8Array, options: {
    onlyIf: { etagDoesNotMatch: string };
    httpMetadata: { contentType: string };
  }): Promise<unknown>;
  delete(key: string | string[]): Promise<void>;
}

export const storyAssetBucket = new AsyncLocalStorage<StoryAssetBucket | undefined>();

export function requireStoryAssetBucket() {
  const bucket = storyAssetBucket.getStore();
  if (!bucket) throw new Error("Missing private illustration binding");
  return bucket;
}

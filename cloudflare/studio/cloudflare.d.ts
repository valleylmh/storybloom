declare module "cloudflare:workers" {
  export class WorkerEntrypoint<T = unknown> { protected env: T }
  export class DurableObject {
    protected ctx: { storage: {
      kv: { get<T>(key: string): T | undefined; put(key: string, value: unknown): void; delete(key: string): void };
      setAlarm(timestamp: number): Promise<void>;
    } };
  }
  export const env: unknown;
}

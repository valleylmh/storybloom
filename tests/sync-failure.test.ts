import { describe, expect, it } from "vitest";
import { describeSyncFailure, SyncFailure } from "@/lib/sync/sync-failure";

describe("account sync diagnostics", () => {
  it("identifies the failing cloud collection and reports only the service code", () => {
    const message = describeSyncFailure(new SyncFailure("growth", {
      code: "PGRST205", message: "private filename / family identifier",
    }), "device");
    expect(message).toContain("读取云端成长记录");
    expect(message).toContain("PGRST205");
    expect(message).not.toContain("private");
  });
  it("distinguishes local storage, network, session and permission failures", () => {
    expect(describeSyncFailure(new Error("storage blocked"), "device")).toContain("本机存储");
    expect(describeSyncFailure(new TypeError("Failed to fetch"), "books")).toContain("切换网络");
    expect(describeSyncFailure({ status: 401 }, "upload")).toContain("重新登录");
    expect(describeSyncFailure({ statusCode: "403", code: "42501" }, "books")).toContain("权限");
  });
});

import { describe, expect, it } from "vitest";
import { createConversationSwapGate } from "./swap-gate";
import { describeStorageFailure } from "./storage-failure";

describe("conversation database swap waiters", () => {
  it("wakes all pending and subsequent requests with a structured error if reopen failed", async () => {
    const gate = createConversationSwapGate();
    gate.begin();
    const read = gate.wait();
    const write = gate.wait();
    const results = Promise.allSettled([read, write]);
    gate.finish();
    expect(gate.swapping).toBe(false);
    expect(gate.available).toBe(false);
    for (const result of await results) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(
          describeStorageFailure(result.reason, "operation")
        ).toMatchObject({
          code: "database_locked",
          phase: "operation"
        });
      }
    }
    await expect(gate.wait()).rejects.toMatchObject({
      code: "database_locked"
    });
  });

  it("releases pending requests when reopened successfully", async () => {
    const gate = createConversationSwapGate();
    gate.begin();
    const pending = gate.wait();
    gate.reopened();
    gate.finish();
    await expect(pending).resolves.toBeUndefined();
    expect(gate.available).toBe(true);
    await expect(gate.wait()).resolves.toBeUndefined();
  });
});

import { expect, it } from "vitest";
import { connect, device, MemoryDav } from "./sync-test-support";

it("cancels a connection at shutdown and does not initiate a fresh connection", async () => {
  let began!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    began = resolve;
  });
  class WaitingDav extends MemoryDav {
    override async test(signal?: AbortSignal): Promise<void> {
      began(signal!);
      await new Promise<void>((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason), {
          once: true
        })
      );
    }
  }
  const client = device("shutdown", new WaitingDav());
  const running = expect(connect(client)).rejects.toHaveProperty(
    "name",
    "AbortError"
  );
  const signal = await started;
  await client.service.close();
  expect(signal.aborted).toBe(true);
  await running;
  await expect(connect(client)).rejects.toThrow("同步已停止");
});

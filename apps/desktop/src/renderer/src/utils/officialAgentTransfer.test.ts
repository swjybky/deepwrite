import type {
  OfficialAgentTransferInput,
  OfficialAgentTransferResult
} from "@deepwrite/contracts/renderer";
import { expect, it } from "vitest";
import { submitOfficialAgentTransfer } from "./officialAgentTransfer";

it("replays the pending account transaction after a lost receipt and a reopened form", async () => {
  const disk = new Map<string, string>();
  const storage = {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => {
      disk.set(key, value);
    },
    removeItem: (key: string) => {
      disk.delete(key);
    }
  };
  const ledger = new Map<string, string>();
  const requests: OfficialAgentTransferInput[] = [];
  let loseReceipt = true;
  async function transfer(input: OfficialAgentTransferInput) {
    requests.push(input);
    if (!ledger.has(input.idempotencyKey))
      ledger.set(input.idempotencyKey, input.amountCny);
    if (loseReceipt) {
      loseReceipt = false;
      throw new Error("Connection closed after transfer");
    }
    return {
      idempotencyKey: input.idempotencyKey
    } as OfficialAgentTransferResult;
  }
  const send = (account: string, amount: string) =>
    submitOfficialAgentTransfer(account, amount, transfer, storage);
  await expect(send("account-A", "10")).rejects.toThrow("Connection closed");
  await expect(
    submitOfficialAgentTransfer(
      "account-A",
      "10",
      async () => {
        throw {
          code: "official_agent.insufficient_model_balance",
          message: "Balance changed since the first request."
        };
      },
      storage
    )
  ).rejects.toMatchObject({
    code: "official_agent.insufficient_model_balance"
  });
  await send("account-B", "10");
  await send("account-A", "50");
  await send("account-A", "010.000000");
  expect(requests[3]).toEqual(requests[0]);
  expect(ledger.size).toBe(3);
  expect(disk.size).toBe(0);
  await send("account-A", "10.00");
  expect(ledger.size).toBe(4);
});

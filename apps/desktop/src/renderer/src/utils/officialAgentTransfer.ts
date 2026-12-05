import type {
  OfficialAgentTransferInput,
  OfficialAgentTransferResult
} from "@deepwrite/contracts/renderer";
import { uiStorage } from "./uiStorage";
import { getErrorCode } from "../i18n/errors";
import { formatMicrosDecimal, parseDecimalMicros } from "./officialAgentMoney";

function pendingTransferSlot(tenantId: string, micros: bigint): string {
  return `deepwrite.official-agent.pending-transfer/${encodeURIComponent(tenantId)}/${micros}`;
}

export function hasPendingOfficialAgentTransfer(
  tenantId: string,
  micros: bigint
): boolean {
  return uiStorage().getItem(pendingTransferSlot(tenantId, micros)) !== null;
}

const declinedTransfers = new Set([
  "official_agent.invalid_amount",
  "official_agent.below_min_transfer",
  "official_agent.above_max_transfer",
  "official_agent.unlimited_key_not_transferable",
  "official_agent.insufficient_model_balance",
  "official_agent.transfer_disabled"
]);

export async function submitOfficialAgentTransfer(
  tenantId: string,
  amount: string,
  transfer: (
    input: OfficialAgentTransferInput
  ) => Promise<OfficialAgentTransferResult>,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = uiStorage()
): Promise<OfficialAgentTransferResult> {
  const micros = parseDecimalMicros(amount);
  if (micros === null || micros <= 0n)
    throw new Error("Invalid transfer amount.");
  const slot = pendingTransferSlot(tenantId, micros);
  const pending = storage.getItem(slot);
  const idempotencyKey = pending ?? crypto.randomUUID();
  // Record the intent before dispatch. A lost reply or a renderer restart must replay it.
  storage.setItem(slot, idempotencyKey);
  const clearConfirmed = () => {
    if (storage.getItem(slot) === idempotencyKey) storage.removeItem(slot);
  };
  let result: OfficialAgentTransferResult;
  try {
    result = await transfer({
      tenantId,
      amountCny: formatMicrosDecimal(micros, { minDecimals: 0 }),
      idempotencyKey
    });
  } catch (error) {
    // A rejected replay cannot resolve an earlier attempt whose receipt was lost.
    if (!pending && declinedTransfers.has(getErrorCode(error) ?? ""))
      clearConfirmed();
    throw error;
  }
  if (result.idempotencyKey !== idempotencyKey) {
    throw new Error("Transfer receipt did not match the pending transaction.");
  }
  clearConfirmed();
  return result;
}

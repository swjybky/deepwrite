import type { DwPresetSummary } from "@deepwrite/contracts/renderer";
import { ref } from "vue";

export const dwPresetWorkbenchTarget = ref<string | null>(null);

export function openPresetInWorkbench(id: string): void {
  dwPresetWorkbenchTarget.value = id;
}

export type RequestedPreset =
  { kind: "open"; id: string } | { kind: "missing" };

export function resolveRequestedPreset(
  summaries: readonly Pick<DwPresetSummary, "id">[],
  id: string
): RequestedPreset {
  return summaries.some((summary) => summary.id === id)
    ? { kind: "open", id }
    : { kind: "missing" };
}

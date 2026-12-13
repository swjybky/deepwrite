import { ref, shallowRef } from "vue";
import type {
  AntigravityUsageFailureReason,
  AntigravityUsageResult
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";

type ReadyUsage = Extract<AntigravityUsageResult, { state: "ready" }>;

// Shared across indicators: each refresh spawns the Antigravity CLI.
const data = shallowRef<ReadyUsage | null>(null);
const error = ref<AntigravityUsageFailureReason | null>(null);
const loading = ref(false);
let fetchedAtMs = 0;

export function useAntigravityQuota() {
  /** Refresh unless the last good reading is younger than `maxAgeMs`. */
  async function refresh(maxAgeMs = 60_000): Promise<void> {
    const api = deepwriteApi()?.antigravity;
    if (!api || loading.value) return;
    if (data.value && !error.value && Date.now() - fetchedAtMs < maxAgeMs)
      return;
    loading.value = true;
    try {
      const result = await api.usage();
      if (result.state === "ready") {
        data.value = result;
        error.value = null;
        fetchedAtMs = Date.now();
      } else {
        error.value = result.reason;
      }
    } catch {
      error.value = "command_failed";
    } finally {
      loading.value = false;
    }
  }

  return { data, error, loading, refresh };
}

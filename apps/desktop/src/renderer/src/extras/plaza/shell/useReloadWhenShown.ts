import { watch } from "vue";
import type { PlazaAccount } from "./usePlazaAccount";

/** Loads on first show, on every return, and when another account signs in. */
export function useReloadWhenShown(
  active: () => boolean,
  account: PlazaAccount,
  load: () => void
): void {
  watch(
    [active, () => account.userId],
    ([shown]) => {
      if (shown) load();
    },
    { immediate: true }
  );
}

import { shallowRef } from "vue";

/** Set while the DW preset workbench holds unsaved edits; resolves true to leave. */
export const dwPresetLeaveGuard = shallowRef<(() => Promise<boolean>) | null>(
  null
);

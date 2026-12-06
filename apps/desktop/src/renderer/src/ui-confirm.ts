import type { RendererBeforeCloseContext } from "@deepwrite/contracts";
import { readonly, shallowRef } from "vue";

export interface UiConfirmRequest {
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

type ConfirmChoice = "confirm" | "alternative" | "cancel";

interface PendingConfirm extends UiConfirmRequest {
  alternativeLabel?: string;
  resolve: (choice: ConfirmChoice) => void;
}

const pending = shallowRef<PendingConfirm | null>(null);

export const uiConfirmRequest = readonly(pending);

/** In-app replacement for window.confirm; resolves false when dismissed. */
export function uiConfirm(request: UiConfirmRequest): Promise<boolean> {
  return uiConfirmChoice(request).then((choice) => choice === "confirm");
}

export function uiConfirmChoice(
  request: UiConfirmRequest & { alternativeLabel?: string },
  context?: RendererBeforeCloseContext
): Promise<ConfirmChoice> {
  if (context) {
    return context.reveal().then(() => {
      if (context.isCancelled()) return "cancel";
      return openConfirm(request, context);
    });
  }
  return openConfirm(request);
}

function openConfirm(
  request: UiConfirmRequest & { alternativeLabel?: string },
  context?: RendererBeforeCloseContext
): Promise<ConfirmChoice> {
  pending.value?.resolve("cancel");
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | undefined = undefined;
    const entry: PendingConfirm = {
      ...request,
      resolve(choice) {
        unsubscribe?.();
        resolve(choice);
      }
    };
    pending.value = entry;
    unsubscribe = context?.onCancelled(() => {
      if (pending.value === entry) settleUiConfirm("cancel");
    });
  });
}

export function settleUiConfirm(choice: ConfirmChoice): void {
  const current = pending.value;
  if (!current) return;
  pending.value = null;
  current.resolve(choice);
}

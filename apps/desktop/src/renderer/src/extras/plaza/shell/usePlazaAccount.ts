import { shallowRef } from "vue";
import type { DeepWriteApi, MarketplaceSession } from "@deepwrite/contracts";
import { requireMarketplaceLogin } from "../../../stores/marketplaceLoginPrompt";
import { uiMessage } from "../../../ui-feedback";
import { marketplaceAccountError } from "../../../utils/marketplaceAccountError";
import { shellT as t } from "./shellLabels";

export interface PlazaAccountOptions {
  api(): Pick<DeepWriteApi, "marketplace"> | undefined;
  initialSession: MarketplaceSession | null;
  onSessionChange(session: MarketplaceSession): void;
}

/** The sign-in shared by every plaza; browsing works without it. */
export function usePlazaAccount(options: PlazaAccountOptions) {
  const session = shallowRef(options.initialSession);

  function apply(next: MarketplaceSession): void {
    session.value = next;
    options.onSessionChange(next);
  }

  async function restore(): Promise<void> {
    try {
      const next = await options.api()?.marketplace.session();
      if (next) apply(next);
    } catch {
      // Keep the current view when the session itself is unreachable.
    }
  }

  return {
    get session() {
      return session.value;
    },
    get signedIn() {
      return session.value?.authenticated === true;
    },
    /** Lists reload when this changes. */
    get userId() {
      return session.value?.user?.id ?? "";
    },
    /** Takes over a session that another part of the app already announced. */
    follow(next: MarketplaceSession | null): void {
      session.value = next;
    },
    apply,
    restore,
    requireLogin(next: () => void): void {
      requireMarketplaceLogin(session.value?.authenticated === true, next);
    },
    /** Reports a failed request, which may also mean the sign-in expired. */
    async failed(
      error: unknown,
      fallback: string,
      describe = marketplaceAccountError
    ): Promise<void> {
      uiMessage.error(describe(error, fallback));
      await restore();
    },
    /** Resolves to false when the account is still signed in. */
    async logout(): Promise<boolean> {
      try {
        const next = await options.api()?.marketplace.logout();
        if (!next) return false;
        apply(next);
        uiMessage.success(t("signedOut"));
        return true;
      } catch (error) {
        uiMessage.error(marketplaceAccountError(error, t("signOutFailed")));
        return false;
      }
    }
  };
}

export type PlazaAccount = ReturnType<typeof usePlazaAccount>;

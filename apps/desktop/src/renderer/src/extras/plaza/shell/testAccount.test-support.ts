import { vi } from "vitest";
import type { MarketplaceSession } from "@deepwrite/contracts";
import { usePlazaAccount } from "./usePlazaAccount";

/** A signed-in account whose session stays valid. */
export function signedInTestAccount() {
  const session = {
    authenticated: true,
    user: { id: "user", displayName: "Writer" }
  } as MarketplaceSession;
  return usePlazaAccount({
    api: () => ({ marketplace: { session: async () => session } }) as never,
    initialSession: session,
    onSessionChange: vi.fn()
  });
}

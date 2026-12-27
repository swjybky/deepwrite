import type { DetachedWindowKey } from "@deepwrite/contracts";
import { MORE_FEATURE_IDS } from "@deepwrite/contracts/renderer";

const params = new URLSearchParams(
  typeof window === "undefined" ? "" : window.location?.search
);
const key = params.get("key");
export const detachedKey: DetachedWindowKey | null =
  params.get("windowMode") === "detached" &&
  (key === "agent-teams" ||
    MORE_FEATURE_IDS.some((id) => key === "more-feature:" + id))
    ? (key as DetachedWindowKey)
    : null;

import type {
  MarketplaceContentType,
  MarketplaceSkillKind
} from "@deepwrite/contracts/renderer";
import { registerFeatureMessages } from "../../i18n";
import { formatError } from "../../i18n/errors";
import skillMarketplacePageEn from "../../i18n/messages/components/skillMarketplacePage/en-US";
import skillMarketplacePageZh from "../../i18n/messages/components/skillMarketplacePage/zh-CN";
import { formatMarketplaceContractError } from "../../utils/marketplacePublishContent";

export const skillPlazaT = registerFeatureMessages(
  "components.skillMarketplacePage",
  {
    "zh-CN": skillMarketplacePageZh,
    "en-US": skillMarketplacePageEn
  }
);
const t = skillPlazaT;

export const SKILL_CONTENT_TYPES = ["group", "library", "skill"] as const;
export const SKILL_KINDS = ["style", "general", "plot", "other"] as const;

export function contentTypeLabel(type: MarketplaceContentType): string {
  return type === "group"
    ? t("skillGroup")
    : type === "library"
      ? t("skillLibrary")
      : t("singleSkill");
}

export function skillKindLabel(kind: MarketplaceSkillKind): string {
  return kind === "style"
    ? t("writingStyle")
    : kind === "general"
      ? t("general")
      : kind === "plot"
        ? t("plot")
        : t("other");
}

export function skillPlazaError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return formatError(error, fallback);
  const cleaned = error.message
    .replace(
      /^Error invoking remote method '[^']+': (?:[A-Za-z_$][\w$]*Error|Error):\s*/u,
      ""
    )
    .replace(/^Error:\s*/u, "");
  return formatMarketplaceContractError(cleaned) ?? cleaned;
}

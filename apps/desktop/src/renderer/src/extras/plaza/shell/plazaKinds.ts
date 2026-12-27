import type {
  MarketplaceContentType,
  PlazaContentType,
  PlazaMyPublication,
  PlazaMyPublicationType
} from "@deepwrite/contracts/renderer";
import type { InjectionKey } from "vue";
import { shellT as t } from "./shellLabels";

export const PLAZA_KINDS = [
  "skills",
  "teams",
  "presets",
  "experiences",
  "writing"
] as const;
export type PlazaKind = (typeof PLAZA_KINDS)[number];
export const publishCurrentKindKey: InjectionKey<() => void> =
  Symbol("publishCurrentKind");

export const plazaKindLabel = (kind: PlazaKind): string => t(kind);

const PUBLISH_LABELS = {
  skills: "publishSkills",
  teams: "publishTeams",
  presets: "publishPresets",
  experiences: "publishExperiences",
  writing: "publishWriting"
} as const;
export const plazaPublishLabel = (kind: PlazaKind): string =>
  t(PUBLISH_LABELS[kind]);

export const PUBLICATION_TYPES: Record<PlazaKind, PlazaMyPublicationType> = {
  skills: "skills",
  teams: "agent-teams",
  presets: "dw-presets",
  experiences: "experiences",
  writing: "writing-samples"
};

/** Which plaza a publication belongs to, and its name in that plaza's API. */
export type PublicationTarget =
  | { kind: "skills"; contentType: MarketplaceContentType; id: string }
  | { kind: "teams"; id: string }
  | {
      kind: "presets" | "experiences" | "writing";
      contentType: PlazaContentType;
      id: string;
    };

export function publicationTarget({
  kind,
  id
}: Pick<PlazaMyPublication, "kind" | "id">): PublicationTarget {
  switch (kind) {
    case "skill":
      return { kind: "skills", contentType: "skill", id };
    case "skill_library":
      return { kind: "skills", contentType: "library", id };
    case "skill_group":
      return { kind: "skills", contentType: "group", id };
    case "agent_team":
      return { kind: "teams", id };
    case "dw_preset":
      return { kind: "presets", contentType: kind, id };
    case "experience":
      return { kind: "experiences", contentType: kind, id };
    case "writing_sample":
      return { kind: "writing", contentType: kind, id };
  }
}

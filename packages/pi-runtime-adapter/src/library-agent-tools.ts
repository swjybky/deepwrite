import {
  type BuildLibraryAgentToolsInput,
  type LibraryAgentToolDetails
} from "./library-agent-tools/types";
import { type AgentTool } from "@earendil-works/pi-agent-core";
import {
  workspaceDomain,
  profileDomain,
  allowedStageIds,
  readableLibraries,
  mutableEntries,
  mutableOverview
} from "./library-agent-tools/workspace";
import {
  buildListTool,
  buildReadTool,
  buildSearchTool
} from "./library-agent-tools/read-tools";
import { buildCreateTool } from "./library-agent-tools/create-tool";
import {
  buildEditTool,
  buildEditOverviewTool
} from "./library-agent-tools/edit-tools";

export const LIBRARY_AGENT_TOOL_MANIFEST = {
  material: [
    "list_material_entries",
    "read_material_entry",
    "search_material_entries",
    "create_material_entry",
    "edit_material_entry",
    "edit_material_library_overview"
  ],
  skill: [
    "list_skill_entries",
    "read_skill_entry",
    "search_skill_entries",
    "create_skill_entry",
    "edit_skill_entry",
    "edit_skill_library_overview"
  ]
} as const;

export function buildLibraryAgentTools(
  input: BuildLibraryAgentToolsInput
): AgentTool[] {
  const domain = workspaceDomain(input.workspace);
  if (profileDomain(input.profile) !== domain) {
    throw new Error(
      "Library agent profile domain does not match the workspace snapshot."
    );
  }
  const readOnly = input.workspace.readOnly;
  const writeStages = allowedStageIds(domain);
  if (!writeStages.length) {
    throw new Error(
      "Library workspace snapshot does not expose any allowed stages."
    );
  }
  const libraries = readableLibraries(input.workspace);
  const entries =
    input.sharedState?.entries ?? mutableEntries(input.workspace, readOnly);
  const overview =
    input.sharedState?.overview ?? mutableOverview(input.workspace);
  const readStages = [
    ...new Set([
      ...writeStages,
      ...entries.map((entry) => entry.stageId).filter(Boolean)
    ])
  ];
  const accessedEntryIds = new Set<string>();
  const readTools = [
    buildListTool(input, domain, entries, readStages, libraries),
    buildReadTool(
      input,
      domain,
      entries,
      readStages,
      libraries,
      accessedEntryIds
    ),
    buildSearchTool(
      input,
      domain,
      entries,
      readStages,
      libraries,
      accessedEntryIds
    )
  ];
  return readOnly
    ? readTools
    : [
        ...readTools,
        buildCreateTool(input, domain, entries, writeStages, accessedEntryIds),
        buildEditTool(input, domain, entries, readStages, accessedEntryIds),
        buildEditOverviewTool(input, domain, overview)
      ];
}

export function isLibraryAgentToolDetails(
  value: unknown
): value is LibraryAgentToolDetails {
  if (!value || typeof value !== "object" || !("kind" in value)) return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === "none" ||
    kind === "library-mutation-batch" ||
    kind === "library-structure-mutation" ||
    kind === "library-entry-mutation" ||
    kind === "library-overview-mutation"
  );
}

export type {
  BuildLibraryAgentToolsInput,
  LibraryAgentToolDetails
} from "./library-agent-tools/types";

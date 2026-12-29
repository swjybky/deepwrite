import {
  getLibraryBindingMode,
  isBuiltinAgentTeamId,
  isBuiltinCatalogProjectId,
  resolveResourceBindings
} from "@deepwrite/contracts";
import {
  ExternalListLibrariesResultSchema,
  ExternalLibraryDetailSchema,
  ExternalListAgentTeamsResultSchema,
  ExternalListPresetsResultSchema,
  type ExternalWorkBindings
} from "@deepwrite/contracts/external-control";
import { mappedLibraryContent } from "../../utilities/antigravity-mapping";
import { safeProjection } from "../external-control/virtual-directory-scope";
import { sanitizeFolderName } from "./path-guard";
import {
  json,
  sha,
  page,
  ordinal,
  type ProjectionFile,
  type Tool
} from "./projection";
import { shortId } from "./genre-paths";

const named = (title: string, id: string) =>
  sanitizeFolderName(title, 28) + "__" + shortId(id);
function collectPresets(value: unknown, set: Set<string>) {
  if (value && typeof value === "object") {
    const preset = (value as { dwPreset?: { preset?: { id?: string } } })
      .dwPreset?.preset;
    if (preset?.id) set.add(preset.id);
    for (const item of Object.values(value)) collectPresets(item, set);
  }
}
export async function projectAssets(
  call: Tool,
  bindings: ExternalWorkBindings,
  includeGlobal: boolean,
  presetsEnabled: boolean
) {
  const files: ProjectionFile[] = [];
  const catalog: {
    domain: string;
    id: string;
    title: string;
    boundToThisBook: boolean;
  }[] = [];
  const presetIds = new Set<string>();
  const materialSpec = resolveResourceBindings(
    bindings.linkedMaterialLibraryIds,
    bindings.linkedMaterialEntries
  );
  const skillSpec = resolveResourceBindings(
    bindings.linkedSkillLibraryIds,
    bindings.linkedSkillEntries
  );
  const { libraries } = ExternalListLibrariesResultSchema.parse(
    await call("list_libraries", {})
  );
  for (const { id: libraryId, title, domain } of libraries) {
    const mode = getLibraryBindingMode(
      domain === "skill" ? skillSpec : materialSpec,
      libraryId
    );
    const bound = mode.mode !== "none";
    const activeEntryIds =
      mode.mode === "entries" ? new Set(mode.entryIds) : undefined;
    catalog.push({ domain, id: libraryId, title, boundToThisBook: bound });
    if (!bound && !includeGlobal) continue;
    const builtin = isBuiltinCatalogProjectId(libraryId);
    const activeDir =
      "active/" +
      domain +
      "s/" +
      (builtin ? "[只读] " : "") +
      named(title, libraryId);
    const libraryDir =
      "library/" +
      domain +
      "s/" +
      (builtin ? "[只读] " : "") +
      named(title, libraryId);
    const { entries } = ExternalLibraryDetailSchema.parse(
      await call("get_library", { libraryId })
    );
    if (bound) {
      files.push({
        path: activeDir + "/_meta.json",
        libraryId,
        text: json({ libraryId, title, domain, readonly: true })
      });
    }
    if ((!bound || activeEntryIds) && includeGlobal) {
      const hasInactiveEntries =
        !bound || entries.some((entry) => !activeEntryIds!.has(entry.id));
      if (hasInactiveEntries) {
        files.push({
          path: libraryDir + "/_meta.json",
          libraryId,
          text: json({ libraryId, title, domain, readonly: true })
        });
      }
    }
    for (const [i, entry] of entries.entries()) {
      const entryId = entry.id;
      const entryBound =
        mode.mode === "all" ||
        (mode.mode === "entries" && activeEntryIds!.has(entryId));
      if (!entryBound && !includeGlobal) continue;
      const content = await page(call, { libraryId, entryId });
      const assetKey = `${domain}:${libraryId}:${entryId}` as const;
      const dir = entryBound ? activeDir : libraryDir;
      const path =
        dir + "/" + ordinal(i) + "-" + named(entry.title, entryId) + ".md";
      files.push({
        path,
        ...content,
        assetKey
      });
      if (entryBound && domain === "skill") {
        const slug =
          entry.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/gu, "-")
            .replace(/^-|-$/gu, "")
            .slice(0, 38) || "skill";
        const native =
          ".agents/skills/" +
          slug +
          "-" +
          sha(assetKey).slice(0, 12) +
          "/SKILL.md";
        files.push({
          path: native,
          text: mappedLibraryContent(
            "skill",
            native,
            entry.title,
            content.text
          ),
          revision: content.revision,
          assetKey
        });
      }
    }
  }
  const { teams } = ExternalListAgentTeamsResultSchema.parse(
    await call("list_agent_teams", {})
  );
  for (const { id: teamId, name, type } of teams) {
    const bound = bindings.effectiveTeamIds.includes(teamId);
    catalog.push({
      domain: "team",
      id: teamId,
      title: name,
      boundToThisBook: bound
    });
    if (!bound && (!includeGlobal || type !== bindings.type)) continue;
    const { team } = ExternalListAgentTeamsResultSchema.parse(
      await call("list_agent_teams", { teamId })
    );
    if (!team) throw Error("Missing team " + teamId);
    if (bound) collectPresets(team.settings, presetIds);
    const builtin = isBuiltinAgentTeamId(teamId);
    files.push({
      path:
        (bound ? "active/" : "library/") +
        "teams/" +
        (builtin ? "[只读] " : "") +
        named(name, teamId) +
        ".json",
      text: safeProjection(team.settings) + "\n",
      revision: team.revision,
      assetKey: `team:${teamId}`
    });
  }
  if (presetsEnabled) {
    const { presets } = ExternalListPresetsResultSchema.parse(
      await call("list_presets", {})
    );
    for (const { id: presetId, name } of presets) {
      const bound = presetIds.has(presetId);
      catalog.push({
        domain: "preset",
        id: presetId,
        title: name,
        boundToThisBook: bound
      });
      if (!bound && !includeGlobal) continue;
      const { preset } = ExternalListPresetsResultSchema.parse(
        await call("list_presets", { presetId })
      );
      if (!preset) throw Error("Missing preset " + presetId);
      files.push({
        path:
          (bound ? "active/" : "library/") +
          "presets/" +
          named(name, presetId) +
          ".json",
        text: safeProjection(preset.content) + "\n",
        revision: preset.revision,
        assetKey: `preset:${presetId}`
      });
    }
  }
  files.push(
    { path: "library/_catalog.json", text: json(catalog) },
    { path: "active/_bindings.json", text: json(bindings) },
    {
      path: "active/materials/_index.md",
      text:
        files
          .filter(
            (f) =>
              f.path.startsWith("active/materials/") && f.path.endsWith(".md")
          )
          .map((f) => "- " + f.path)
          .join("\n") + "\n"
    }
  );
  return files;
}

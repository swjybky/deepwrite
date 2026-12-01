import {
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  createDwPresetMember,
  dwPresetMemberSystemPrompt,
  hashDwPreset,
  type DwPreset,
  type DwPresetMember,
  type ShortAgentSubagentDefinition
} from "@deepwrite/contracts/renderer";

export function hasNewerDwPreset(
  member: Pick<DwPresetMember, "preset">,
  libraryVersion: number | undefined
): boolean {
  return libraryVersion !== undefined && libraryVersion > member.preset.version;
}

export interface DwPresetMemberUpdate {
  member: DwPresetMember;
  defaultModeReset: boolean;
  droppedOverrides: string[];
}

export function updateDwPresetMember(
  member: DwPresetMember,
  latest: DwPreset
): DwPresetMemberUpdate {
  const defaultModeReset = !latest.modes.some(
    (mode) => mode.id === member.defaultMode
  );
  const variantOverrides: DwPresetMember["variantOverrides"] = {};
  const droppedOverrides: string[] = [];
  for (const [groupId, variantId] of Object.entries(member.variantOverrides)) {
    const group = latest.groups.find(({ id }) => id === groupId);
    const valid =
      group !== undefined &&
      (variantId === null || group.variants.some(({ id }) => id === variantId));
    if (valid) variantOverrides[groupId] = variantId;
    else
      droppedOverrides.push(
        member.preset.groups.find(({ id }) => id === groupId)?.name ?? groupId
      );
  }
  return {
    member: {
      preset: latest,
      hash: hashDwPreset(latest),
      defaultMode: defaultModeReset ? latest.modes[0]!.id : member.defaultMode,
      variantOverrides
    },
    defaultModeReset,
    droppedOverrides
  };
}

export interface DwPresetDiffItem {
  kind: "group" | "variant" | "mode";
  change: "added" | "removed" | "changed";
  label: string;
}

export interface DwPresetDiff {
  personaChanged: boolean;
  items: DwPresetDiffItem[];
}

function diffById<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
  describe: (item: T) => string,
  push: (change: DwPresetDiffItem["change"], item: T, previous?: T) => void
): void {
  const previous = new Map(before.map((item) => [item.id, item]));
  for (const item of after) {
    const old = previous.get(item.id);
    if (!old) push("added", item);
    else if (describe(old) !== describe(item)) push("changed", item, old);
  }
  const current = new Set(after.map(({ id }) => id));
  for (const item of before) if (!current.has(item.id)) push("removed", item);
}

export function diffDwPresets(before: DwPreset, after: DwPreset): DwPresetDiff {
  const items: DwPresetDiffItem[] = [];
  diffById(
    before.groups,
    after.groups,
    (group) => group.name,
    (change, group) => items.push({ kind: "group", change, label: group.name })
  );
  for (const group of after.groups) {
    const old = before.groups.find(({ id }) => id === group.id);
    if (!old) continue;
    diffById(
      old.variants,
      group.variants,
      (variant) => JSON.stringify([variant.name, variant.content]),
      (change, variant) =>
        items.push({
          kind: "variant",
          change,
          label: `${group.name} / ${variant.name}`
        })
    );
  }
  diffById(
    before.modes,
    after.modes,
    (mode) => JSON.stringify(mode),
    (change, mode) => items.push({ kind: "mode", change, label: mode.name })
  );
  return {
    personaChanged:
      JSON.stringify(before.persona) !== JSON.stringify(after.persona),
    items
  };
}

export interface DwPresetSubagentInput {
  id: string;
  name: string;
  description: string;
  preset: DwPreset;
  defaultMode: string;
  variantOverrides: DwPresetMember["variantOverrides"];
  model: Pick<
    ShortAgentSubagentDefinition,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature"
  >;
}

export function createDwPresetSubagent(
  input: DwPresetSubagentInput
): ShortAgentSubagentDefinition {
  const { model } = input;
  return {
    id: input.id,
    name: input.name.trim().slice(0, SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH),
    description: input.description.trim(),
    systemPrompt: dwPresetMemberSystemPrompt(input.preset),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: model.modelMode,
    ...(model.modelMode === "custom" && model.modelId
      ? {
          modelId: model.modelId,
          ...(model.thinkingLevel !== undefined
            ? { thinkingLevel: model.thinkingLevel }
            : {}),
          ...(model.thinkingLevel === "off" && model.temperature !== undefined
            ? { temperature: model.temperature }
            : {})
        }
      : {}),
    dwPreset: {
      ...createDwPresetMember(input.preset, input.defaultMode),
      variantOverrides: input.variantOverrides
    }
  };
}

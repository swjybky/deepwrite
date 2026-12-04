import {
  DW_PRESET_LIMITS,
  DwPresetSchema,
  type DwPreset,
  type DwPresetDialogueTurn,
  type DwPresetGroup,
  type DwPresetMode,
  type DwPresetVariant,
  type DwPresetWorldInput
} from "@deepwrite/contracts/renderer";
import { createCatalogId } from "@deepwrite/shared";

export type DwPresetTab = "persona" | "parts" | "modes" | "test" | "info";

/** A request from another tab to show one group (and version) in Parts. */
export interface DwPresetPartFocus {
  groupId: string;
  variantId: string | null;
  nonce: number;
}

type IdFactory = (prefix: string) => string;

const GUIDED_GROUPS = [
  "world",
  "chapter",
  "style",
  "emotion",
  "tone",
  "pov"
] as const;
export type DwPresetGuideKey = (typeof GUIDED_GROUPS)[number];

export function guideKeyForGroup(groupId: string): DwPresetGuideKey | null {
  return GUIDED_GROUPS.find((key) => key === groupId) ?? null;
}

export function charCount(text: string): number {
  return text.length;
}

export function isDwPresetDirty(
  base: DwPreset | null,
  draft: DwPreset | null
): boolean {
  return JSON.stringify(base) !== JSON.stringify(draft);
}

function freshId(prefix: string, taken: Iterable<string>, create: IdFactory) {
  const used = new Set(taken);
  let id = create(prefix);
  while (used.has(id)) id = create(prefix);
  return id;
}

export function uniqueName(name: string, names: Iterable<string>): string {
  const used = new Set(names);
  if (!used.has(name)) return name;
  for (let index = 2; ; index += 1) {
    const candidate = `${name}（${index}）`;
    if (!used.has(candidate)) return candidate;
  }
}

function replaceGroup(
  preset: DwPreset,
  groupId: string,
  change: (group: DwPresetGroup) => DwPresetGroup
): DwPreset {
  return {
    ...preset,
    groups: preset.groups.map((group) =>
      group.id === groupId ? change(group) : group
    )
  };
}

function dropSelections(
  modes: readonly DwPresetMode[],
  matches: (groupId: string, variantId: string | null) => boolean
): DwPresetMode[] {
  return modes.map((mode) => ({
    ...mode,
    selection: Object.fromEntries(
      Object.entries(mode.selection).filter(
        ([groupId, variantId]) => !matches(groupId, variantId)
      )
    )
  }));
}

export function move<T>(items: readonly T[], index: number, delta: -1 | 1) {
  const target = index + delta;
  if (
    index < 0 ||
    index >= items.length ||
    target < 0 ||
    target >= items.length
  )
    return [...items];
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

export function canAddGroup(preset: DwPreset): boolean {
  return preset.groups.length < DW_PRESET_LIMITS.groups;
}

export function canAddVariant(group: DwPresetGroup): boolean {
  return group.variants.length < DW_PRESET_LIMITS.variantsPerGroup;
}

export function canAddMode(preset: DwPreset): boolean {
  return preset.modes.length < DW_PRESET_LIMITS.modes;
}

export function addGroup(
  preset: DwPreset,
  name: string,
  create: IdFactory = createCatalogId
): { preset: DwPreset; id: string } {
  const id = freshId(
    "group",
    preset.groups.map(({ id }) => id),
    create
  );
  return {
    preset: {
      ...preset,
      groups: [...preset.groups, { id, name, variants: [] }]
    },
    id
  };
}

export function renameGroup(
  preset: DwPreset,
  groupId: string,
  name: string
): DwPreset {
  return replaceGroup(preset, groupId, (group) => ({ ...group, name }));
}

export function moveGroup(
  preset: DwPreset,
  groupId: string,
  delta: -1 | 1
): DwPreset {
  return {
    ...preset,
    groups: move(
      preset.groups,
      preset.groups.findIndex(({ id }) => id === groupId),
      delta
    )
  };
}

export function removeGroup(preset: DwPreset, groupId: string): DwPreset {
  return {
    ...preset,
    groups: preset.groups.filter(({ id }) => id !== groupId),
    modes: dropSelections(preset.modes, (group) => group === groupId)
  };
}

export function addVariant(
  preset: DwPreset,
  groupId: string,
  name: string,
  content = "",
  create: IdFactory = createCatalogId
): { preset: DwPreset; id: string } {
  const group = preset.groups.find(({ id }) => id === groupId);
  if (!group) return { preset, id: "" };
  const id = freshId(
    "variant",
    group.variants.map(({ id }) => id),
    create
  );
  const variant: DwPresetVariant = {
    id,
    name: uniqueName(
      name,
      group.variants.map((item) => item.name)
    ),
    content
  };
  return {
    preset: replaceGroup(preset, groupId, (current) => ({
      ...current,
      variants: [...current.variants, variant]
    })),
    id
  };
}

export function updateVariant(
  preset: DwPreset,
  groupId: string,
  variantId: string,
  patch: Partial<Pick<DwPresetVariant, "name" | "content">>
): DwPreset {
  return replaceGroup(preset, groupId, (group) => ({
    ...group,
    variants: group.variants.map((variant) =>
      variant.id === variantId ? { ...variant, ...patch } : variant
    )
  }));
}

export function removeVariant(
  preset: DwPreset,
  groupId: string,
  variantId: string
): DwPreset {
  const next = replaceGroup(preset, groupId, (group) => ({
    ...group,
    variants: group.variants.filter(({ id }) => id !== variantId)
  }));
  return {
    ...next,
    modes: dropSelections(
      next.modes,
      (group, variant) => group === groupId && variant === variantId
    )
  };
}

export function copyVariant(
  preset: DwPreset,
  groupId: string,
  source: Pick<DwPresetVariant, "name" | "content">,
  copyName: (name: string) => string,
  create: IdFactory = createCatalogId
): { preset: DwPreset; id: string } {
  return addVariant(
    preset,
    groupId,
    copyName(source.name),
    source.content,
    create
  );
}

export function addMode(
  preset: DwPreset,
  name: string,
  create: IdFactory = createCatalogId
): { preset: DwPreset; id: string } {
  const id = freshId(
    "mode",
    preset.modes.map(({ id }) => id),
    create
  );
  return {
    preset: {
      ...preset,
      modes: [
        ...preset.modes,
        {
          id,
          name: uniqueName(
            name,
            preset.modes.map((mode) => mode.name)
          ),
          instruction: "",
          requiredInputs: [],
          selection: {}
        }
      ]
    },
    id
  };
}

export function removeMode(preset: DwPreset, modeId: string): DwPreset {
  return { ...preset, modes: preset.modes.filter(({ id }) => id !== modeId) };
}

function replaceMode(
  preset: DwPreset,
  modeId: string,
  change: (mode: DwPresetMode) => DwPresetMode
): DwPreset {
  return {
    ...preset,
    modes: preset.modes.map((mode) =>
      mode.id === modeId ? change(mode) : mode
    )
  };
}

export function updateMode(
  preset: DwPreset,
  modeId: string,
  patch: Partial<Pick<DwPresetMode, "name" | "instruction">>
): DwPreset {
  return replaceMode(preset, modeId, (mode) => ({ ...mode, ...patch }));
}

export function toggleRequiredInput(
  preset: DwPreset,
  modeId: string,
  input: DwPresetWorldInput
): DwPreset {
  return replaceMode(preset, modeId, (mode) => ({
    ...mode,
    requiredInputs: mode.requiredInputs.includes(input)
      ? mode.requiredInputs.filter((item) => item !== input)
      : [...mode.requiredInputs, input]
  }));
}

/** `null` means "use no version of this group"; a missing key means the same. */
export function setModeSelection(
  preset: DwPreset,
  modeId: string,
  groupId: string,
  variantId: string | null
): DwPreset {
  return replaceMode(preset, modeId, (mode) => {
    const { [groupId]: _removed, ...rest } = mode.selection;
    return {
      ...mode,
      selection: variantId === null ? rest : { ...rest, [groupId]: variantId }
    };
  });
}

export function dialogueEndsWithPersona(
  dialogue: readonly DwPresetDialogueTurn[]
): boolean {
  return dialogue.length === 0 || dialogue.at(-1)!.speaker === "persona";
}

export function addDialogueTurn(preset: DwPreset): DwPreset {
  const last = preset.persona.dialogue.at(-1);
  return updateDialogue(preset, [
    ...preset.persona.dialogue,
    { speaker: last?.speaker === "user" ? "persona" : "user", text: "" }
  ]);
}

export function updateDialogue(
  preset: DwPreset,
  dialogue: DwPresetDialogueTurn[]
): DwPreset {
  return { ...preset, persona: { ...preset.persona, dialogue } };
}

export type DwPresetIssueLabels = {
  persona: string;
  parts: string;
  modes: string;
  info: string;
};

export interface DwPresetIssue {
  tab: DwPresetTab;
  location: string;
  message: string;
}

export function firstPresetIssue(
  preset: DwPreset,
  labels: DwPresetIssueLabels
): DwPresetIssue | null {
  const result = DwPresetSchema.safeParse(preset);
  if (result.success) return null;
  const issue = result.error.issues[0]!;
  const [head, index, sub, subIndex] = issue.path;
  if (head === "persona")
    return { tab: "persona", location: labels.persona, message: issue.message };
  if (head === "groups" || head === "modes") {
    const tab = head === "groups" ? "parts" : "modes";
    const item = typeof index === "number" ? preset[head][index] : undefined;
    const variant =
      head === "groups" &&
      sub === "variants" &&
      typeof subIndex === "number" &&
      item &&
      "variants" in item
        ? item.variants[subIndex]
        : undefined;
    const names = [item?.name, variant?.name].filter(Boolean);
    return {
      tab,
      location: [labels[tab], ...names].join(" › "),
      message: issue.message
    };
  }
  return { tab: "info", location: labels.info, message: issue.message };
}

export function countLabel(text: string): string {
  return `${charCount(text).toLocaleString("en-US")} / ${DW_PRESET_LIMITS.textCharacters.toLocaleString("en-US")}`;
}

export function eventValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

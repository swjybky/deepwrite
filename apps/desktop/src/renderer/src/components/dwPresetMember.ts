import type {
  DwPreset,
  DwPresetMember,
  DwPresetMode
} from "@deepwrite/contracts/renderer";

export function hasNewerDwPreset(
  member: Pick<DwPresetMember, "preset">,
  libraryVersion: number | undefined
): boolean {
  return libraryVersion !== undefined && libraryVersion > member.preset.version;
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

export interface DwPresetModeGroup {
  /** Text before the first dash of the mode names, or null for names without one. */
  prefix: string | null;
  modes: DwPresetMode[];
}

const MODE_PREFIX = /^(.+?)\s*[-－–—]\s*\S/u;

/** Groups modes by their name prefix ("种田文-正文" → "种田文"), in first-seen order. */
export function groupDwPresetModes(
  modes: readonly DwPresetMode[]
): DwPresetModeGroup[] {
  const groups: DwPresetModeGroup[] = [];
  for (const mode of modes) {
    const prefix = MODE_PREFIX.exec(mode.name.trim())?.[1]?.trim() || null;
    const group = groups.find((item) => item.prefix === prefix);
    if (group) group.modes.push(mode);
    else groups.push({ prefix, modes: [mode] });
  }
  return groups;
}

export interface DwPresetModeChoice {
  enabledModes: string[];
  defaultMode: string;
}

/** Turns modes on or off for a member; the last enabled mode cannot be turned off. */
export function toggleDwPresetModes(
  preset: Pick<DwPreset, "modes">,
  current: {
    enabledModes?: readonly string[] | undefined;
    defaultMode: string;
  },
  modeIds: readonly string[],
  enabled: boolean
): DwPresetModeChoice {
  const before = new Set(
    current.enabledModes ?? preset.modes.map(({ id }) => id)
  );
  const after = new Set(before);
  for (const id of modeIds) {
    if (enabled) after.add(id);
    else after.delete(id);
  }
  const ordered = preset.modes
    .map(({ id }) => id)
    .filter((id) => after.has(id));
  if (ordered.length === 0)
    return {
      enabledModes: preset.modes
        .map(({ id }) => id)
        .filter((id) => before.has(id)),
      defaultMode: current.defaultMode
    };
  return {
    enabledModes: ordered,
    defaultMode: ordered.includes(current.defaultMode)
      ? current.defaultMode
      : ordered[0]!
  };
}

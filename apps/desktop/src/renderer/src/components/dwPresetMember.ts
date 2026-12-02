import type { DwPreset, DwPresetMember } from "@deepwrite/contracts/renderer";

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

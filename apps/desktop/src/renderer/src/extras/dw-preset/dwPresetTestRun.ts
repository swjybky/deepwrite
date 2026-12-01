import {
  DW_PRESET_LIMITS,
  DW_PRESET_WORLD_INPUTS,
  compileDwPreset,
  compileDwPresetFixed,
  resolveDwPresetSelection,
  type CompiledDwPreset,
  type CompiledDwPresetFixed,
  type DwPreset,
  type DwPresetLocale,
  type DwPresetSample,
  type DwPresetSegment,
  type DwPresetWorldPack
} from "@deepwrite/contracts/renderer";

export const FOLLOW_MODE = "";
export const NO_VARIANT = "@none";

export type WorldForm = Record<
  (typeof DW_PRESET_WORLD_INPUTS)[number] | "task",
  string
>;

export function emptyWorldForm(): WorldForm {
  return {
    rules: "",
    characters: "",
    entries: "",
    state: "",
    previous: "",
    task: ""
  };
}

export function worldFromSample(sample: DwPresetSample): WorldForm {
  const { rules, characters, entries, state, previous, task } = sample;
  return { rules, characters, entries, state, previous, task };
}

export function worldPackFromForm(form: WorldForm): DwPresetWorldPack {
  return { ...form };
}

export function callVariants(
  choices: Readonly<Record<string, string>>
): Record<string, string | null> {
  const variants: Record<string, string | null> = {};
  for (const [groupId, choice] of Object.entries(choices))
    if (choice !== FOLLOW_MODE)
      variants[groupId] = choice === NO_VARIANT ? null : choice;
  return variants;
}

export function canSaveSample(preset: DwPreset, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > DW_PRESET_LIMITS.nameCharacters)
    return false;
  return (
    preset.samples.some((sample) => sample.name === trimmed) ||
    preset.samples.length < DW_PRESET_LIMITS.samples
  );
}

export function saveSample(
  preset: DwPreset,
  name: string,
  world: WorldForm
): DwPreset {
  const sample: DwPresetSample = { name: name.trim(), ...world };
  const index = preset.samples.findIndex(({ name }) => name === sample.name);
  return {
    ...preset,
    samples:
      index < 0
        ? [...preset.samples, sample]
        : preset.samples.map((item, at) => (at === index ? sample : item))
  };
}

export type ModeFixedCount =
  { ok: true; characters: number } | { ok: false; message: string };

export function modeFixedCount(
  preset: DwPreset,
  modeId: string,
  locale: DwPresetLocale
): ModeFixedCount {
  const selection = resolveDwPresetSelection(preset, { mode: modeId });
  if (!selection.ok) return { ok: false, message: selection.error.message };
  const fixed = compileDwPresetFixed(preset, selection.value, { locale });
  return fixed.ok
    ? { ok: true, characters: fixed.value.fixedCharacters }
    : { ok: false, message: fixed.error.message };
}

export interface RequestPreviewQuery {
  modeId: string;
  choices: Readonly<Record<string, string>>;
  world: WorldForm;
}

export type RequestPreview =
  | { ok: false; message: string }
  | {
      ok: true;
      compiled: CompiledDwPresetFixed | CompiledDwPreset;
      worldCharacters: number | null;
      worldProblem: string | null;
    };

export function previewRequest(
  preset: DwPreset,
  query: RequestPreviewQuery,
  locale: DwPresetLocale
): RequestPreview {
  const selection = resolveDwPresetSelection(preset, {
    mode: query.modeId,
    callVariants: callVariants(query.choices)
  });
  if (!selection.ok) return { ok: false, message: selection.error.message };
  const options = { locale, dialogueMode: "messages" } as const;
  const full = compileDwPreset(
    preset,
    selection.value,
    worldPackFromForm(query.world),
    options
  );
  if (full.ok)
    return {
      ok: true,
      compiled: full.value,
      worldCharacters: full.value.worldCharacters,
      worldProblem: null
    };
  const fixed = compileDwPresetFixed(preset, selection.value, options);
  if (!fixed.ok) return { ok: false, message: fixed.error.message };
  return {
    ok: true,
    compiled: fixed.value,
    worldCharacters: null,
    worldProblem: full.error.message
  };
}

export function segmentVariantLabel(
  preset: DwPreset,
  segment: DwPresetSegment
): string | null {
  if (segment.kind !== "variant") return null;
  const group = preset.groups.find(({ id }) => id === segment.groupId);
  const variant = group?.variants.find(({ id }) => id === segment.variantId);
  return group && variant ? `${group.name} · ${variant.name}` : segment.title;
}

export interface TestRunSummary {
  modeName: string;
  variants: { group: string; variant: string | null }[];
  model: string;
}

export function describeRunConfig(
  preset: DwPreset,
  modeId: string,
  choices: Readonly<Record<string, string>>,
  model: string
): TestRunSummary {
  const variants: TestRunSummary["variants"] = [];
  for (const [groupId, variantId] of Object.entries(callVariants(choices))) {
    const group = preset.groups.find(({ id }) => id === groupId);
    if (!group) continue;
    const name =
      variantId === null
        ? null
        : (group.variants.find(({ id }) => id === variantId)?.name ??
          variantId);
    variants.push({ group: group.name, variant: name });
  }
  return {
    modeName: preset.modes.find(({ id }) => id === modeId)?.name ?? modeId,
    variants,
    model
  };
}

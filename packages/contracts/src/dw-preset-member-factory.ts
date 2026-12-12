import {
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  type ShortAgentSubagentDefinition
} from "./agent-team";
import type { DwPreset } from "./dw-preset";
import type { DwPresetMember } from "./dw-preset-member";

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/** Contracts must run in the Renderer, where `node:crypto` is unavailable and `crypto.subtle` is async. */
function digestSha256(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((bytes.length * 8) / 2 ** 32));
  view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);

  const h = Uint32Array.of(
    0x6a09e667,
    0xbb67ae85,
    0x3c6ef372,
    0xa54ff53a,
    0x510e527f,
    0x9b05688c,
    0x1f83d9ab,
    0x5be0cd19
  );
  const w = new Uint32Array(64);
  const rotr = (value: number, bits: number) =>
    (value >>> bits) | (value << (32 - bits));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = Array.from(h);
    for (let i = 0; i < 64; i += 1) {
      const t1 =
        (hh! +
          (rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)) +
          ((e! & f!) ^ (~e! & g!)) +
          K[i]! +
          w[i]!) >>>
        0;
      const t2 =
        ((rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)) +
          ((a! & b!) ^ (a! & c!) ^ (b! & c!))) >>>
        0;
      hh = g;
      g = f;
      f = e;
      e = (d! + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((value, i) => {
      h[i] = (h[i]! + value!) >>> 0;
    });
  }
  return Array.from(h, (value) => value.toString(16).padStart(8, "0")).join("");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export function hashDwPreset(preset: DwPreset): string {
  return digestSha256(canonicalJson(preset));
}

export function createDwPresetMember(
  preset: DwPreset,
  defaultMode: string = preset.modes[0]!.id,
  enabledModes?: readonly string[]
): DwPresetMember {
  return {
    preset,
    hash: hashDwPreset(preset),
    defaultMode,
    ...(enabledModes ? { enabledModes: [...enabledModes] } : {}),
    variantOverrides: {}
  };
}

export function dwPresetMemberSystemPrompt(
  preset: Pick<DwPreset, "name" | "version">
): string {
  return `DW 预设成员：${preset.name} v${preset.version}。运行时使用预设编译出的提示词。`;
}

interface DwPresetMemberUpdate {
  member: DwPresetMember;
  defaultModeReset: boolean;
  droppedOverrides: string[];
  /** Names of enabled modes the new version no longer has. */
  droppedModes: string[];
}

export function updateDwPresetMember(
  member: DwPresetMember,
  latest: DwPreset
): DwPresetMemberUpdate {
  const droppedModes: string[] = [];
  let enabledModes: string[] | undefined;
  if (member.enabledModes) {
    enabledModes = member.enabledModes.filter((modeId) => {
      const kept = latest.modes.some(({ id }) => id === modeId);
      if (!kept)
        droppedModes.push(
          member.preset.modes.find(({ id }) => id === modeId)?.name ?? modeId
        );
      return kept;
    });
    // Nothing the member had enabled survives: fall back to every mode.
    if (enabledModes.length === 0) enabledModes = undefined;
  }
  const routable = enabledModes ?? latest.modes.map(({ id }) => id);
  const defaultModeReset = !routable.includes(member.defaultMode);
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
      defaultMode: defaultModeReset ? routable[0]! : member.defaultMode,
      ...(enabledModes ? { enabledModes } : {}),
      variantOverrides
    },
    defaultModeReset,
    droppedOverrides,
    droppedModes
  };
}

export interface DwPresetSubagentInput {
  id: string;
  name: string;
  description: string;
  preset: DwPreset;
  defaultMode: string;
  enabledModes?: readonly string[];
  variantOverrides: DwPresetMember["variantOverrides"];
  model: Pick<
    ShortAgentSubagentDefinition,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
  >;
}

export function createDwPresetSubagent(
  input: DwPresetSubagentInput
): ShortAgentSubagentDefinition {
  const { model } = input;
  const baseSlot =
    model.modelMode === "custom"
      ? (model.modelOverrides?.base ??
        (model.modelId && model.thinkingLevel !== undefined
          ? {
              channel: "base" as const,
              modelId: model.modelId,
              thinkingLevel: model.thinkingLevel,
              ...(model.thinkingLevel === "off" &&
              model.temperature !== undefined
                ? { temperature: model.temperature }
                : {})
            }
          : undefined))
      : undefined;
  const antigravitySlot =
    model.modelMode === "custom"
      ? model.modelOverrides?.antigravity
      : undefined;
  const modelOverrides =
    baseSlot || antigravitySlot
      ? {
          ...(baseSlot ? { base: { ...baseSlot } } : {}),
          ...(antigravitySlot ? { antigravity: { ...antigravitySlot } } : {})
        }
      : undefined;
  return {
    id: input.id,
    name: input.name.trim().slice(0, SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH),
    description: input.description.trim(),
    systemPrompt: dwPresetMemberSystemPrompt(input.preset),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: model.modelMode,
    ...(baseSlot
      ? {
          modelId: baseSlot.modelId,
          thinkingLevel: baseSlot.thinkingLevel,
          ...(baseSlot.thinkingLevel === "off" &&
          baseSlot.temperature !== undefined
            ? { temperature: baseSlot.temperature }
            : {})
        }
      : {}),
    ...(modelOverrides ? { modelOverrides } : {}),
    dwPreset: {
      ...createDwPresetMember(
        input.preset,
        input.defaultMode,
        input.enabledModes
      ),
      variantOverrides: input.variantOverrides
    }
  };
}

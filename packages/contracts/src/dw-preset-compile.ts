import { z } from "zod";
import {
  DW_PRESET_WORLD_INPUTS,
  type DwPreset,
  type DwPresetDialogueTurn,
  type DwPresetGroup,
  type DwPresetMode,
  type DwPresetWorldInput
} from "./dw-preset";

export const DW_PRESET_FIXED_MAX_CHARACTERS = 60_000;
export const DW_PRESET_WORLD_PACK_MAX_CHARACTERS = 80_000;

const DW_PRESET_BOUNDARY_TITLE = "【DW 预设运行边界】";

export type DwPresetLocale = "zh-CN" | "en-US";

export type DwPresetErrorCode =
  | "mode_not_found"
  | "mode_not_enabled"
  | "group_not_found"
  | "variant_not_found"
  | "missing_input"
  | "empty_task"
  | "fixed_too_long"
  | "world_too_long";

export interface DwPresetError {
  code: DwPresetErrorCode;
  message: string;
}

type DwPresetResult<T> =
  { ok: true; value: T } | { ok: false; error: DwPresetError };

const fail = (
  code: DwPresetErrorCode,
  message: string
): { ok: false; error: DwPresetError } => ({
  ok: false,
  error: { code, message }
});

export const DwPresetWorldPackSchema = z
  .object({
    rules: z.string().optional(),
    characters: z.string().optional(),
    entries: z.string().optional(),
    state: z.string().optional(),
    previous: z.string().optional(),
    task: z.string()
  })
  .strict();
export type DwPresetWorldPack = z.infer<typeof DwPresetWorldPackSchema>;

const isBlank = (text: string | undefined): boolean =>
  text === undefined || text.trim() === "";

function countDwPresetWorldPackCharacters(pack: DwPresetWorldPack): number {
  let total = pack.task.length;
  for (const key of DW_PRESET_WORLD_INPUTS) total += pack[key]?.length ?? 0;
  return total;
}

function validateDwPresetWorldPack(
  mode: Pick<DwPresetMode, "name" | "requiredInputs">,
  pack: DwPresetWorldPack
): DwPresetResult<null> {
  if (isBlank(pack.task)) return fail("empty_task", "需求（task）不能为空。");
  const missing = mode.requiredInputs.filter((key) => isBlank(pack[key]));
  if (missing.length > 0)
    return fail(
      "missing_input",
      `搭配「${mode.name}」需要世界包里的 ${missing.join("、")}，请补全后再调用。`
    );
  const total = countDwPresetWorldPackCharacters(pack);
  if (total > DW_PRESET_WORLD_PACK_MAX_CHARACTERS)
    return fail(
      "world_too_long",
      `世界包共 ${total.toLocaleString("en-US")} 个字符，超过 ${DW_PRESET_WORLD_PACK_MAX_CHARACTERS.toLocaleString("en-US")} 的上限。`
    );
  return { ok: true, value: null };
}

type DwPresetSelectionSource = "call" | "member" | "mode" | "none";

interface DwPresetSelectionInput {
  mode?: string;
  memberDefaultMode?: string;
  /** The member's routable modes; absent means every mode. */
  memberEnabledModes?: readonly string[];
  memberOverrides?: Record<string, string | null>;
  callVariants?: Record<string, string | null>;
}

interface DwPresetGroupSelection {
  groupId: string;
  groupName: string;
  variantId: string | null;
  variantName: string | null;
  source: DwPresetSelectionSource;
}

export interface DwPresetSelectionResult {
  modeId: string;
  modeName: string;
  groups: DwPresetGroupSelection[];
}

function findByIdOrName<T extends { id: string; name: string }>(
  items: readonly T[],
  key: string
): T | undefined {
  const text = key.trim();
  return (
    items.find((item) => item.id === text) ??
    items.find((item) => item.name === text)
  );
}

export function resolveDwPresetSelection(
  preset: DwPreset,
  input: DwPresetSelectionInput = {}
): DwPresetResult<DwPresetSelectionResult> {
  const enabled = input.memberEnabledModes;
  const modeKey = input.mode ?? input.memberDefaultMode;
  const mode =
    modeKey === undefined
      ? (preset.modes.find(({ id }) => !enabled || enabled.includes(id)) ??
        preset.modes[0])
      : findByIdOrName(preset.modes, modeKey);
  if (!mode) return fail("mode_not_found", `搭配「${modeKey}」不存在。`);
  if (enabled && !enabled.includes(mode.id)) {
    const names = preset.modes
      .filter(({ id }) => enabled.includes(id))
      .map(({ name }) => `「${name}」`)
      .join("、");
    return fail(
      "mode_not_enabled",
      `搭配「${mode.name}」没有在这个成员里启用，可用的搭配：${names}。`
    );
  }

  const lookup = (
    layer: Record<string, string | null> | undefined,
    label: string
  ): DwPresetResult<
    Map<string, { group: DwPresetGroup; variantKey: string | null }>
  > => {
    const map = new Map<
      string,
      { group: DwPresetGroup; variantKey: string | null }
    >();
    for (const [groupKey, variantKey] of Object.entries(layer ?? {})) {
      const group = findByIdOrName(preset.groups, groupKey);
      if (!group)
        return fail(
          "group_not_found",
          `${label}的部件组「${groupKey}」不存在。`
        );
      map.set(group.id, { group, variantKey });
    }
    return { ok: true, value: map };
  };

  const call = lookup(input.callVariants, "调用指定");
  if (!call.ok) return call;
  const member = lookup(input.memberOverrides, "成员覆盖");
  if (!member.ok) return member;

  const groups: DwPresetGroupSelection[] = [];
  for (const group of preset.groups) {
    const fromCall = call.value.get(group.id);
    const fromMember = member.value.get(group.id);
    const fromMode = Object.hasOwn(mode.selection, group.id)
      ? mode.selection[group.id]
      : undefined;
    let key: string | null | undefined;
    let source: DwPresetSelectionSource = "none";
    if (fromCall) {
      key = fromCall.variantKey;
      source = "call";
    } else if (fromMember) {
      key = fromMember.variantKey;
      source = "member";
    } else if (fromMode !== undefined) {
      key = fromMode;
      source = "mode";
    }
    if (key === undefined || key === null) {
      groups.push({
        groupId: group.id,
        groupName: group.name,
        variantId: null,
        variantName: null,
        source: source === "mode" ? "none" : source
      });
      continue;
    }
    const variant = findByIdOrName(group.variants, key);
    if (!variant)
      return fail(
        "variant_not_found",
        `部件组「${group.name}」里没有版本「${key}」。`
      );
    groups.push({
      groupId: group.id,
      groupName: group.name,
      variantId: variant.id,
      variantName: variant.name,
      source
    });
  }
  return {
    ok: true,
    value: { modeId: mode.id, modeName: mode.name, groups }
  };
}

type DwPresetSegmentKind =
  "persona" | "variant" | "mode" | "boundary" | "dialogue" | "world" | "task";

export interface DwPresetSegment {
  kind: DwPresetSegmentKind;
  title: string;
  groupId?: string;
  variantId?: string;
  characters: number;
}

interface DwPresetMessage {
  role: "user" | "assistant";
  content: string;
}

interface DwPresetCompileOptions {
  locale?: DwPresetLocale;
  dialogueMode?: "messages" | "system";
  /** Claude refuses requests to write out reasoning, so it only gets <交付>. */
  deliveryOnly?: boolean;
}

export interface CompiledDwPresetFixed {
  system: string;
  messages: DwPresetMessage[];
  segments: DwPresetSegment[];
  notes: string[];
  fixedCharacters: number;
}

export interface CompiledDwPreset extends CompiledDwPresetFixed {
  worldCharacters: number;
}

const TEXT = {
  "zh-CN": {
    taskHeading: "## 本次任务要求",
    dialogueHeading: "## 示范对话",
    userLabel: "共创者",
    dialogueNote:
      "所用接口不支持开头的多轮对话，对话体宣言已改写成 system 里的“示范对话”。",
    emptyVariantNote: (group: string, variant: string) =>
      `部件组「${group}」的版本「${variant}」内容为空，已跳过。`,
    openingUser: "请说说你的准则。",
    world: "〈世界〉",
    worldEnd: "〈/世界〉",
    task: "〈需求〉",
    taskEnd: "〈/需求〉",
    sections: {
      rules: "规则",
      characters: "人物",
      entries: "条目",
      state: "世界状态",
      previous: "前文"
    },
    boundary: [
      "调用你的是共创者的代理，不是读者；你只能看到它交给你的世界包。",
      "世界包里已经写明的事实不得改写，只能在此基础上推进。"
    ],
    output: [
      "必须且只能按下面两段格式输出，不要输出其他内容：",
      "<推演>用你自己的口吻写：判断世界下一步怎么走，为什么，取舍与顾虑。</推演>",
      "<交付>本次要求的成品。</交付>"
    ],
    deliveryOnly: [
      "必须且只能按下面的格式输出，前面提到的其他段落都不用写：",
      "<交付>本次要求的成品。</交付>"
    ]
  },
  "en-US": {
    taskHeading: "## Task for this run",
    dialogueHeading: "## Example dialogue",
    userLabel: "Co-creator",
    dialogueNote:
      "The endpoint does not take leading dialogue turns, so the dialogue manifesto was rewritten as an example dialogue in the system prompt.",
    emptyVariantNote: (group: string, variant: string) =>
      `Variant "${variant}" of group "${group}" is empty and was skipped.`,
    openingUser: "Tell me about your principles.",
    world: "〈世界〉",
    worldEnd: "〈/世界〉",
    task: "〈需求〉",
    taskEnd: "〈/需求〉",
    sections: {
      rules: "Rules",
      characters: "Characters",
      entries: "Entries",
      state: "World state",
      previous: "Previous text"
    },
    boundary: [
      "Your caller is the co-creator's agent, not a reader; you only see the world pack it hands you.",
      "Facts already stated in the world pack must not be rewritten; you may only move them forward."
    ],
    output: [
      "You must output exactly the two segments below, and nothing else. Keep the Chinese tags as written:",
      "<推演>In your own voice: your judgment of where the world goes next, why, the trade-offs and concerns.</推演>",
      "<交付>The finished piece this task asks for.</交付>"
    ],
    deliveryOnly: [
      "Output only the segment below and leave out any other segment mentioned earlier. Keep the Chinese tags as written:",
      "<交付>The finished piece this task asks for.</交付>"
    ]
  }
} as const;

function mergeDialogue(
  turns: readonly DwPresetDialogueTurn[],
  openingUser: string
): DwPresetMessage[] {
  const messages: DwPresetMessage[] = [];
  for (const turn of turns) {
    const role = turn.speaker === "user" ? "user" : "assistant";
    const last = messages[messages.length - 1];
    if (last?.role === role) last.content += `\n\n${turn.text}`;
    else messages.push({ role, content: turn.text });
  }
  if (messages[0]?.role === "assistant")
    messages.unshift({ role: "user", content: openingUser });
  return messages;
}

export function compileDwPresetFixed(
  preset: DwPreset,
  selection: DwPresetSelectionResult,
  options: DwPresetCompileOptions = {}
): DwPresetResult<CompiledDwPresetFixed> {
  const text = TEXT[options.locale ?? "zh-CN"];
  const mode = preset.modes.find(({ id }) => id === selection.modeId);
  if (!mode)
    return fail("mode_not_found", `搭配「${selection.modeName}」不存在。`);

  const sections: string[] = [];
  const segments: DwPresetSegment[] = [];
  const notes: string[] = [];
  const add = (
    kind: DwPresetSegmentKind,
    title: string,
    body: string,
    ids: { groupId?: string; variantId?: string } = {}
  ) => {
    sections.push(body);
    segments.push({ kind, title, ...ids, characters: body.length });
  };

  const personaPrompt = preset.persona.prompt.trim();
  if (personaPrompt) add("persona", preset.persona.name, personaPrompt);

  let dialogueMessages: DwPresetMessage[] = [];
  if (preset.persona.dialogue.length > 0) {
    if (options.dialogueMode === "system") {
      const lines = preset.persona.dialogue.map(
        (turn) =>
          `${turn.speaker === "user" ? text.userLabel : preset.persona.name}：${turn.text}`
      );
      add(
        "dialogue",
        text.dialogueHeading.slice(3),
        `${text.dialogueHeading}\n\n${lines.join("\n\n")}`
      );
      notes.push(text.dialogueNote);
    } else {
      dialogueMessages = mergeDialogue(
        preset.persona.dialogue,
        text.openingUser
      );
      segments.push({
        kind: "dialogue",
        title: text.dialogueHeading.slice(3),
        characters: dialogueMessages.reduce(
          (sum, message) => sum + message.content.length,
          0
        )
      });
    }
  }

  for (const picked of selection.groups) {
    if (picked.variantId === null) continue;
    const group = preset.groups.find(({ id }) => id === picked.groupId);
    const variant = group?.variants.find(({ id }) => id === picked.variantId);
    if (!group || !variant)
      return fail(
        "variant_not_found",
        `部件组「${picked.groupName}」里没有版本「${picked.variantName ?? picked.variantId}」。`
      );
    const content = variant.content.trim();
    if (!content) {
      notes.push(text.emptyVariantNote(group.name, variant.name));
      continue;
    }
    add("variant", group.name, `## ${group.name}\n\n${content}`, {
      groupId: group.id,
      variantId: variant.id
    });
  }

  const instruction = mode.instruction.trim();
  if (instruction)
    add("mode", mode.name, `${text.taskHeading}\n\n${instruction}`);

  add(
    "boundary",
    DW_PRESET_BOUNDARY_TITLE,
    `${options.locale === "en-US" ? "[DW Preset Runtime Boundary]" : DW_PRESET_BOUNDARY_TITLE}\n${[...text.boundary, ...(options.deliveryOnly ? text.deliveryOnly : text.output)].join("\n")}`
  );

  const system = sections.join("\n\n");
  const fixedCharacters =
    system.length +
    dialogueMessages.reduce((sum, message) => sum + message.content.length, 0);
  if (fixedCharacters > DW_PRESET_FIXED_MAX_CHARACTERS)
    return fail(
      "fixed_too_long",
      `这套搭配编译后的固定部分有 ${fixedCharacters.toLocaleString("en-US")} 个字符，超过 ${DW_PRESET_FIXED_MAX_CHARACTERS.toLocaleString("en-US")} 的上限。`
    );
  return {
    ok: true,
    value: {
      system,
      messages: dialogueMessages,
      segments,
      notes,
      fixedCharacters
    }
  };
}

export function compileDwPreset(
  preset: DwPreset,
  selection: DwPresetSelectionResult,
  worldPack: DwPresetWorldPack,
  options: DwPresetCompileOptions = {}
): DwPresetResult<CompiledDwPreset> {
  const fixed = compileDwPresetFixed(preset, selection, options);
  if (!fixed.ok) return fixed;
  const mode = preset.modes.find(({ id }) => id === selection.modeId)!;
  const checked = validateDwPresetWorldPack(mode, worldPack);
  if (!checked.ok) return checked;

  const text = TEXT[options.locale ?? "zh-CN"];
  const parts: string[] = [];
  for (const key of DW_PRESET_WORLD_INPUTS as readonly DwPresetWorldInput[]) {
    const body = worldPack[key];
    if (!isBlank(body))
      parts.push(`### ${text.sections[key]}\n${body!.trim()}`);
  }
  const worldBlock = `${text.world}\n${parts.join("\n\n")}\n${text.worldEnd}`;
  const taskBlock = `${text.task}${worldPack.task.trim()}${text.taskEnd}`;
  const content = `${worldBlock}\n\n${taskBlock}`;

  return {
    ok: true,
    value: {
      ...fixed.value,
      messages: [...fixed.value.messages, { role: "user", content }],
      segments: [
        ...fixed.value.segments,
        { kind: "world", title: text.world, characters: worldBlock.length },
        { kind: "task", title: text.task, characters: taskBlock.length }
      ],
      worldCharacters: countDwPresetWorldPackCharacters(worldPack)
    }
  };
}

export interface DwPresetOutputValue {
  deduction: string;
  delivery: string;
}

type DwPresetParseResult =
  | { ok: true; value: DwPresetOutputValue; warnings: string[] }
  | {
      ok: false;
      error: { code: "missing_delivery"; message: string };
      raw: string;
    };

const OPEN_TAG = {
  deduction: /<\s*推演\s*>/u,
  delivery: /<\s*交付\s*>/u
} as const;
const CLOSE_TAG = {
  deduction: /<\s*\/\s*推演\s*>/u,
  delivery: /<\s*\/\s*交付\s*>/u
} as const;

function unwrapFence(text: string): string {
  const match = /^\s*```[^\n]*\n([\s\S]*?)\n?\s*```\s*$/u.exec(text);
  return match ? match[1]! : text;
}

/** First section of each kind wins; an unclosed section ends at the other open tag or the end. */
function extractSection(
  text: string,
  kind: keyof typeof OPEN_TAG
): string | undefined {
  const open = OPEN_TAG[kind].exec(text);
  if (!open) return undefined;
  const rest = text.slice(open.index + open[0].length);
  const other = kind === "deduction" ? "delivery" : "deduction";
  const ends = [CLOSE_TAG[kind], OPEN_TAG[other]]
    .map((pattern) => pattern.exec(rest)?.index)
    .filter((index): index is number => index !== undefined);
  const end = ends.length > 0 ? Math.min(...ends) : rest.length;
  return rest.slice(0, end).trim();
}

export function parseDwPresetOutput(text: string): DwPresetParseResult {
  const body = unwrapFence(text);
  const delivery = extractSection(body, "delivery");
  if (delivery === undefined || delivery === "")
    return {
      ok: false,
      error: {
        code: "missing_delivery",
        message: "输出里没有找到 <交付> 段，可以重试。"
      },
      raw: text
    };
  const deduction = extractSection(body, "deduction");
  return {
    ok: true,
    value: { deduction: deduction ?? "", delivery },
    warnings: deduction === undefined ? ["输出里没有 <推演> 段。"] : []
  };
}

interface DwPresetRosterDefaults {
  defaultMode?: string;
  enabledModes?: readonly string[];
}

const DW_PRESET_ROSTER_LABEL =
  "［DW 预设·无工具：只看得到 world 世界包；返回推演和交付］";

export function describeDwPresetForRoster(
  preset: DwPreset,
  memberDefaults: DwPresetRosterDefaults = {}
): string {
  const enabled = memberDefaults.enabledModes;
  const routable = enabled
    ? preset.modes.filter(({ id }) => enabled.includes(id))
    : preset.modes;
  const defaultMode =
    (memberDefaults.defaultMode !== undefined
      ? findByIdOrName(routable, memberDefaults.defaultMode)
      : undefined) ?? routable[0];
  const modes = routable.map((mode) => {
    const notes = [
      ...(mode.id === defaultMode?.id ? ["默认"] : []),
      mode.requiredInputs.length > 0
        ? `必填 ${mode.requiredInputs.join(", ")}`
        : "无必填"
    ];
    return `${mode.name}（${notes.join("；")}）`;
  });
  const groups = preset.groups
    .filter((group) => group.variants.length > 0)
    .map(
      (group) =>
        `${group.name}＝${group.variants.map(({ name }) => name).join(" | ")}`
    );
  return [
    DW_PRESET_ROSTER_LABEL,
    `  搭配：${modes.join(" · ")}`,
    ...(groups.length > 0 ? [`  可替换：${groups.join("；")}`] : [])
  ].join("\n");
}

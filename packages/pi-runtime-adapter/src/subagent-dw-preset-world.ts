import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  SUBAGENT_DW_PRESET_WORLD_SNAPSHOT_MAX_LENGTH,
  type DwPresetWorldPack
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { isLongKindOfId } from "./long-agent-tools/entity-registry";
import type { RuntimeSubagentDefinition } from "./subagent-types";
import {
  DW_WORLD_FIELDS,
  type BuildSpawnSubagentToolInput,
  type DwPresetTaskCall,
  type DwReferenceTarget,
  type DwWorldField,
  type DwWorldItem
} from "./subagent-types";

export const DW_REF_PREFIX = "@ref:";
export const DW_REF_SLICE_MAX = 100_000;
export const DW_REF_TAIL_MAX = DW_REF_SLICE_MAX;
const TRAILING_MODIFIER_PATTERN = /\s*#([^\s#=]*)=([^#]*)$/u;
const POSITIVE_INTEGER_PATTERN = /^\d+$/u;
const REF_SUFFIX_HINT = "仅支持 #head=字数、#tail=字数，或不加后缀读取全文";
const MATERIAL_TOOL = "query_linked_material_entries";

interface RawPresetFields {
  mode?: unknown;
  variants?: unknown;
  world?: unknown;
}

interface DwRefSlice {
  head?: number;
  tail?: number;
}

function parseItem(value: unknown, field: string, key: string): DwWorldItem[] {
  if (typeof value !== "string") {
    throw new Error(
      `任务 ${key} 的 world.${field} 每项必须是字符串：直接写文字，或写 ${DW_REF_PREFIX}名称。`
    );
  }
  const text = value.trim();
  if (!text) return [];
  if (!text.startsWith(DW_REF_PREFIX)) return [{ kind: "text", text }];

  let ref = text.slice(DW_REF_PREFIX.length).trim();
  const modifiers: { raw: string; key: string; value: string }[] = [];
  while (true) {
    const match = TRAILING_MODIFIER_PATTERN.exec(ref);
    if (!match) break;
    modifiers.unshift({
      raw: match[0].trim(),
      key: match[1]!,
      value: match[2]!
    });
    ref = ref.slice(0, match.index).trim();
  }

  if (!ref) {
    throw new Error(
      `任务 ${key} 的 world.${field} 引用写法无效：${text.slice(0, 80)}。应为 ${DW_REF_PREFIX}名称，${REF_SUFFIX_HINT}。`
    );
  }
  if (modifiers.length === 0) return [{ kind: "ref", ref }];
  if (modifiers.length > 1) {
    throw new Error(
      `任务 ${key} 的 world.${field} 引用不能同时使用多个后缀（${modifiers.map((modifier) => modifier.raw).join("、")}）：${REF_SUFFIX_HINT}。`
    );
  }
  const modifier = modifiers[0]!;
  if (modifier.key !== "head" && modifier.key !== "tail") {
    throw new Error(
      `任务 ${key} 的 world.${field} 引用后缀「${modifier.raw}」不支持：${REF_SUFFIX_HINT}。`
    );
  }
  if (!POSITIVE_INTEGER_PATTERN.test(modifier.value)) {
    throw new Error(
      `任务 ${key} 的 world.${field} 引用后缀「${modifier.raw}」格式无效：#${modifier.key} 后必须是 1 到 ${DW_REF_SLICE_MAX} 的正整数（${REF_SUFFIX_HINT}）。`
    );
  }
  const count = Number(modifier.value);
  if (!Number.isSafeInteger(count) || count < 1 || count > DW_REF_SLICE_MAX) {
    throw new Error(
      `任务 ${key} 的 world.${field} 的 #${modifier.key} 必须在 1 到 ${DW_REF_SLICE_MAX} 之间（${REF_SUFFIX_HINT}）。`
    );
  }
  return [
    modifier.key === "head"
      ? { kind: "ref", ref, head: count }
      : { kind: "ref", ref, tail: count }
  ];
}

function parseVariants(
  value: unknown,
  key: string
): Record<string, string | null> | undefined {
  if (value === undefined || value === null) return undefined;
  const pairs: [unknown, unknown][] = Array.isArray(value)
    ? value.map((item) =>
        isRecord(item) ? [item.group, item.variant] : [undefined, undefined]
      )
    : isRecord(value)
      ? Object.entries(value)
      : [];
  const result: Record<string, string | null> = {};
  for (const [group, variant] of pairs) {
    const name = typeof group === "string" ? group.trim() : "";
    if (!name || (variant !== null && typeof variant !== "string")) {
      throw new Error(
        `任务 ${key} 的 variants 每项要写 { group, variant }：group 是部件组名，variant 是版本名，null 表示这次不用该组。`
      );
    }
    if (Object.hasOwn(result, name)) {
      throw new Error(`任务 ${key} 的 variants 重复指定了部件组「${name}」。`);
    }
    result[name] = variant === null ? null : variant.trim() || null;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Some providers fill optional fields on every task of a mixed batch. */
export function emptyDwPresetFields({
  mode,
  variants,
  world
}: RawPresetFields): boolean {
  const blank = (value: unknown) => typeof value === "string" && !value.trim();
  // A standalone mode is an explicit request, even when its id is "default".
  const defaultPlaceholder =
    mode === "default" && variants !== undefined && world !== undefined;
  if (mode != null && !blank(mode) && !defaultPlaceholder) return false;
  if (
    variants != null &&
    !(
      (Array.isArray(variants) || isRecord(variants)) &&
      !Object.keys(variants).length
    )
  )
    return false;
  if (world == null) return true;
  if (!isRecord(world)) return false;
  return Object.entries(world).every(
    ([field, values]) =>
      DW_WORLD_FIELDS.some((key) => key === field) &&
      (values == null ||
        blank(values) ||
        (Array.isArray(values) && values.every(blank)))
  );
}

/** Reject actual preset instructions on ordinary members before any task runs. */
export function parseDwPresetCall(
  raw: RawPresetFields,
  definition: Pick<RuntimeSubagentDefinition, "name" | "dwPreset">,
  key: string
): DwPresetTaskCall | undefined {
  if (!definition.dwPreset) {
    if (emptyDwPresetFields(raw)) return undefined;
    const given = ["mode", "variants", "world"].filter(
      (field) => raw[field as keyof RawPresetFields] !== undefined
    );
    throw new Error(
      `成员「${definition.name}」不是 DW 预设成员，不接受 ${given.join("、")}，未执行任何任务。去掉任务 ${key} 的这些字段即可。`
    );
  }
  if (raw.mode !== undefined && typeof raw.mode !== "string") {
    throw new Error(`任务 ${key} 的 mode 必须是搭配名称或 id。`);
  }
  const mode = raw.mode?.trim();
  const variants = parseVariants(raw.variants, key);

  const world: DwPresetTaskCall["world"] = {};
  if (raw.world !== undefined && !isRecord(raw.world)) {
    throw new Error(`任务 ${key} 的 world 必须是对象。`);
  }
  for (const field of Object.keys(raw.world ?? {})) {
    if (!(DW_WORLD_FIELDS as readonly string[]).includes(field)) {
      throw new Error(
        `任务 ${key} 的 world 没有字段 ${field}，可用：${DW_WORLD_FIELDS.join("、")}。`
      );
    }
  }
  for (const field of DW_WORLD_FIELDS) {
    const value = (raw.world as Record<string, unknown> | undefined)?.[field];
    if (value === undefined || value === null) continue;
    const items = (Array.isArray(value) ? value : [value]).flatMap((item) =>
      parseItem(item, field, key)
    );
    if (items.length > 0) world[field] = items;
  }
  return {
    ...(mode ? { mode } : {}),
    ...(variants ? { variants } : {}),
    world
  };
}

export type DwWorldResolution =
  | {
      ok: true;
      pack: Omit<DwPresetWorldPack, "task">;
      snapshot: string;
    }
  | { ok: false; message: string };

type ReadOutcome = { ok: true; text: string } | { ok: false; message: string };

function toolText(result: unknown): string {
  const content = isRecord(result) ? result.content : undefined;
  return Array.isArray(content)
    ? content
        .map((item) =>
          isRecord(item) && typeof item.text === "string" ? item.text : ""
        )
        .join("")
    : "";
}

/** Read tools put a header block before the text, separated by a blank line. */
function bodyOf(text: string, requireHeaderMark: boolean): string | undefined {
  const separator = text.indexOf("\n\n");
  if (separator < 0) return undefined;
  if (requireHeaderMark && !text.startsWith("【")) return undefined;
  return text.slice(separator + 2);
}

function sliceOf(text: string, slice: DwRefSlice): string {
  if (slice.head !== undefined) {
    const characters = Array.from(text);
    return characters.length > slice.head
      ? characters.slice(0, slice.head).join("")
      : text;
  }
  if (slice.tail !== undefined) {
    const characters = Array.from(text);
    return characters.length > slice.tail
      ? characters.slice(-slice.tail).join("")
      : text;
  }
  return text;
}

function readProperties(tool: AgentTool): Record<string, unknown> | undefined {
  const properties = isRecord(tool.parameters)
    ? (tool.parameters as { properties?: unknown }).properties
    : undefined;
  return isRecord(properties) ? properties : undefined;
}

const usesKind = (tool: AgentTool): boolean =>
  Object.hasOwn(readProperties(tool) ?? {}, "kind");

function readParameters(
  tool: AgentTool,
  ref: string
): Record<string, string> | undefined {
  const parts = ref.split("/").map((part) => part.trim());
  if (!readProperties(tool) || parts.some((part) => !part)) return undefined;
  if (usesKind(tool)) {
    if (parts.length < 2 || parts.length > 3) return undefined;
    return {
      kind: parts[0]!,
      id: parts[1]!,
      ...(parts[2] ? { document: parts[2] } : {})
    };
  }
  const [id, document, ...extra] =
    parts.length > 1 && isLongKindOfId(parts[0]!, parts[1]!)
      ? parts.slice(1)
      : parts;
  if (extra.length > 0) return undefined;
  return { id: id!, ...(document ? { document } : {}) };
}

function locatorHint(tool: AgentTool | undefined): string {
  if (!tool) return "";
  return usesKind(tool)
    ? "，或 read 工具的定位 kind/id[/document]"
    : "，或 read 工具的定位 id[/document]（人物和章卡须带 document，如 character_xxx/core_profile）";
}

const CANDIDATE_LIMIT = 30;
const MATERIAL_LINE = /^- (.+?)(?: \[[^\]]+\])? ?[（(]id=/u;
const CANDIDATE_TOKEN_SEPARATORS =
  /[\s/·・、，,。.:：（）()[\]【】《》|_—–]+/gu;

function candidateTokens(text: string): string[] {
  return [...new Set(text.split(CANDIDATE_TOKEN_SEPARATORS).filter(Boolean))];
}

function candidateBigrams(text: string): string[] {
  const chars = Array.from(text.replace(CANDIDATE_TOKEN_SEPARATORS, ""));
  const result = new Set<string>();
  for (let index = 0; index < chars.length - 1; index += 1) {
    result.add(`${chars[index]}${chars[index + 1]}`);
  }
  return [...result];
}

function candidateRelevance(candidate: string, query: string): number {
  const cand = candidate.trim().toLowerCase();
  const q = query.trim().toLowerCase();
  if (!cand || !q) return 0;

  let score = 0;
  if (cand === q) score += 10_000;
  if (cand.startsWith(q)) score += 5_000;
  if (q.startsWith(cand)) score += 4_500 + cand.length * 10;
  if (cand.includes(q)) score += 3_000;
  if (q.includes(cand)) score += 2_500 + cand.length * 10;

  for (const token of candidateTokens(q)) {
    if (cand.includes(token)) {
      score += token.length === 1 ? 20 : 100 + token.length * 10;
    }
  }
  for (const token of candidateTokens(cand)) {
    if (token.length >= 2 && q.includes(token)) {
      score += 80 + token.length * 10;
    }
  }
  for (const bigram of candidateBigrams(q)) {
    if (cand.includes(bigram)) score += 15;
  }
  return score;
}

function rankCandidates(names: readonly string[], query: string): string[] {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique;
  return unique
    .map((name, index) => ({
      name,
      index,
      score: candidateRelevance(name, query)
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.name);
}

/** Reads through the parent's own read-only tools, so scope and permissions stay the parent's. */
function createReferenceReader(
  input: Pick<
    BuildSpawnSubagentToolInput,
    "buildChildTools" | "listReferenceTargets"
  >,
  signal?: AbortSignal
): (ref: string, slice: DwRefSlice) => Promise<ReadOutcome> {
  let tools: AgentTool[] | undefined;
  let targets: DwReferenceTarget[] | undefined;
  // A read tool answers a repeated read with "unchanged" instead of the text.
  const bodies = new Map<string, string>();
  const find = (name: string) => {
    tools ??= input.buildChildTools();
    return tools.find((tool) => tool.name === name);
  };
  const run = async (
    tool: AgentTool,
    params: Record<string, unknown>
  ): Promise<string | undefined> => {
    try {
      const result = await tool.execute(
        "dw-preset-ref",
        params as never,
        signal
      );
      return toolText(result);
    } catch (error: unknown) {
      if (signal?.aborted) throw error;
      return undefined;
    }
  };
  const listTargets = async (): Promise<DwReferenceTarget[]> => {
    if (!targets) {
      try {
        targets = (await input.listReferenceTargets?.(signal)) ?? [];
      } catch (error: unknown) {
        if (signal?.aborted) throw error;
        targets = [];
      }
    }
    return targets;
  };
  const readLocator = async (
    locator: string,
    slice: DwRefSlice
  ): Promise<ReadOutcome | undefined> => {
    const read = find("read");
    const params = read ? readParameters(read, locator) : undefined;
    if (!read || !params) return undefined;
    const key = JSON.stringify(params);
    const known = bodies.get(key);
    if (known !== undefined) return { ok: true, text: sliceOf(known, slice) };
    const text = (await run(read, params)) ?? "";
    const body = bodyOf(text, false);
    const separator = text.indexOf("\n\n");
    const header = separator < 0 ? text : text.slice(0, separator);
    if (
      body === undefined ||
      /^(未返回全文|Full text not returned)/u.test(text) ||
      /\n(分段读取，不授予全文覆盖凭证。|Partial read, no overwrite permission\.)/u.test(
        header
      )
    )
      return undefined;
    bodies.set(key, body);
    return { ok: true, text: sliceOf(body, slice) };
  };
  const materialNames = async (): Promise<string[]> => {
    const material = find(MATERIAL_TOOL);
    if (!material) return [];
    const text = (await run(material, { mode: "list" })) ?? "";
    return text.split("\n").flatMap((line) => {
      const name = MATERIAL_LINE.exec(line)?.[1]?.trim();
      return name ? [name] : [];
    });
  };
  const listed = (names: readonly string[], query: string): string => {
    const ranked = rankCandidates(names, query);
    const shown = ranked.slice(0, CANDIDATE_LIMIT).join("、") || "无";
    return ranked.length > CANDIDATE_LIMIT
      ? `${shown}（共 ${ranked.length} 个，仅列前 ${CANDIDATE_LIMIT} 个）`
      : shown;
  };
  return async (ref, slice) => {
    const matches = (await listTargets()).filter(
      (target) => target.title === ref
    );
    if (matches.length > 1) {
      return {
        ok: false,
        message: `引用「${ref}」在作品里对应多个文档：${matches.map((match) => match.locator).join("、")}。请改写成其中一个定位（read 工具的写法），或先在作品里改成不重名的标题。`
      };
    }
    if (matches[0]) {
      const outcome = await readLocator(matches[0].locator, slice);
      if (outcome) return outcome;
      return {
        ok: false,
        message: `引用「${ref}」读取失败：文档存在但未能取得全文（可能内容过长或不可读）。`
      };
    }
    const material = find(MATERIAL_TOOL);
    if (material) {
      for (const params of [
        { mode: "read", entry_name: ref },
        { mode: "read", entry_id: ref }
      ]) {
        const body = bodyOf((await run(material, params)) ?? "", true);
        if (body !== undefined) return { ok: true, text: sliceOf(body, slice) };
      }
    }
    const outcome = await readLocator(ref, slice);
    if (outcome) return outcome;
    return {
      ok: false,
      message: `引用「${ref}」找不到。当前作品可引用的文档标题：${listed(
        (await listTargets()).map((target) => target.title),
        ref
      )}。已关联素材名：${listed(await materialNames(), ref)}。请改用其中的标题或名称${locatorHint(find("read"))}。`
    };
  };
}

function truncateSnapshot(text: string): string {
  return text.length > SUBAGENT_DW_PRESET_WORLD_SNAPSHOT_MAX_LENGTH
    ? `${text.slice(0, SUBAGENT_DW_PRESET_WORLD_SNAPSHOT_MAX_LENGTH)}\n…（快照已截断，共 ${text.length.toLocaleString("en-US")} 个字符）`
    : text;
}

const FIELD_HEADINGS: Record<DwWorldField, string> = {
  rules: "规则",
  characters: "人物",
  entries: "条目",
  state: "世界状态",
  previous: "前文"
};

export async function resolveDwPresetWorld(
  world: DwPresetTaskCall["world"],
  input: Pick<
    BuildSpawnSubagentToolInput,
    "buildChildTools" | "listReferenceTargets"
  >,
  signal?: AbortSignal
): Promise<DwWorldResolution> {
  const read = createReferenceReader(input, signal);
  const pack: Omit<DwPresetWorldPack, "task"> = {};
  const snapshot: string[] = [];
  for (const field of DW_WORLD_FIELDS) {
    const items = world[field];
    if (!items) continue;
    const parts: string[] = [];
    for (const item of items) {
      if (item.kind === "text") {
        parts.push(item.text);
        continue;
      }
      const outcome = await read(item.ref, {
        ...(item.head === undefined ? {} : { head: item.head }),
        ...(item.tail === undefined ? {} : { tail: item.tail })
      });
      if (!outcome.ok) return { ok: false, message: outcome.message };
      const text = outcome.text.trim();
      parts.push(items.length > 1 ? `#### ${item.ref}\n${text}` : text);
    }
    const joined = parts.join("\n\n");
    pack[field] = joined;
    snapshot.push(`### ${FIELD_HEADINGS[field]}\n${joined}`);
  }
  return {
    ok: true,
    pack,
    snapshot: truncateSnapshot(snapshot.join("\n\n"))
  };
}

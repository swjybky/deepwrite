import { z } from "zod";
import {
  DwPresetSampleSchema,
  DwPresetSchema,
  type DwPreset
} from "./dw-preset";
import {
  DW_PRESET_CHANGE_MAX_OPERATIONS,
  DwPresetPatchOperationSchema,
  type DwPresetPatchOperation,
  type DwPresetTextReplacement
} from "./dw-preset-management";

function replaceUniqueSegments(
  source: string,
  replacements: readonly DwPresetTextReplacement[],
  label: string
): string {
  let next = source;
  for (const [index, { originalText, newText }] of replacements.entries()) {
    const first = next.indexOf(originalText);
    if (first < 0) {
      throw new Error(`${label}中没有找到第 ${index + 1} 个原文片段。`);
    }
    if (next.indexOf(originalText, first + originalText.length) >= 0) {
      throw new Error(
        `${label}中第 ${index + 1} 个原文片段出现多次，请提供更长且唯一的上下文。`
      );
    }
    next = `${next.slice(0, first)}${newText}${next.slice(first + originalText.length)}`;
  }
  return next;
}

function allocateId(
  prefix: "group" | "variant" | "mode",
  existingIds: readonly string[],
  requestedId: string | undefined,
  label: string
): string {
  const used = new Set(existingIds.map((id) => id.toLowerCase()));
  if (requestedId !== undefined) {
    if (used.has(requestedId.toLowerCase())) {
      throw new Error(`${label} id「${requestedId}」已存在。`);
    }
    return requestedId;
  }
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

export function assertValidDwPresetPatchOperation(
  operation: DwPresetPatchOperation
): void {
  switch (operation.action) {
    case "update-info":
      if (operation.name === undefined && operation.description === undefined) {
        throw new Error("update-info 至少需要提供 name 或 description。");
      }
      return;
    case "update-persona":
      if (
        operation.prompt !== undefined &&
        operation.promptReplacements !== undefined
      ) {
        throw new Error(
          "update-persona 中 prompt 与 promptReplacements 只能二选一。"
        );
      }
      if (
        operation.name === undefined &&
        operation.prompt === undefined &&
        operation.promptReplacements === undefined &&
        operation.dialogue === undefined
      ) {
        throw new Error("update-persona 至少需要提供一个修改字段。");
      }
      return;
    case "update-group":
      if (operation.name === undefined && operation.move === undefined) {
        throw new Error("update-group 至少需要提供 name 或 move。");
      }
      return;
    case "update-variant":
      if (
        operation.content !== undefined &&
        operation.contentReplacements !== undefined
      ) {
        throw new Error(
          "update-variant 中 content 与 contentReplacements 只能二选一。"
        );
      }
      if (
        operation.name === undefined &&
        operation.content === undefined &&
        operation.contentReplacements === undefined
      ) {
        throw new Error("update-variant 至少需要提供一个修改字段。");
      }
      return;
    case "update-mode":
      if (
        operation.instruction !== undefined &&
        operation.instructionReplacements !== undefined
      ) {
        throw new Error(
          "update-mode 中 instruction 与 instructionReplacements 只能二选一。"
        );
      }
      if (
        operation.name === undefined &&
        operation.instruction === undefined &&
        operation.instructionReplacements === undefined &&
        operation.requiredInputs === undefined &&
        operation.selectionPatch === undefined
      ) {
        throw new Error("update-mode 至少需要提供一个修改字段。");
      }
      return;
    default:
      return;
  }
}

function applySelectionChanges(
  preset: DwPreset,
  selection: Record<string, string | null>,
  patch: Record<string, string | null>,
  allowMissingGroupOnClear: boolean
): void {
  for (const [groupId, variantId] of Object.entries(patch)) {
    const group = preset.groups.find((item) => item.id === groupId);
    if (variantId === null) {
      if (!group && !(allowMissingGroupOnClear && groupId in selection)) {
        throw new Error(`部件组「${groupId}」不存在。`);
      }
      delete selection[groupId];
      continue;
    }
    if (!group) {
      throw new Error(`部件组「${groupId}」不存在。`);
    }
    if (!group.variants.some((variant) => variant.id === variantId)) {
      throw new Error(`部件组「${group.name}」中不存在版本「${variantId}」。`);
    }
    selection[groupId] = variantId;
  }
}

function applySingleOperation(
  preset: DwPreset,
  operation: DwPresetPatchOperation
): void {
  assertValidDwPresetPatchOperation(operation);
  switch (operation.action) {
    case "update-info": {
      if (operation.name !== undefined) preset.name = operation.name;
      if (operation.description !== undefined) {
        preset.description = operation.description;
      }
      return;
    }
    case "update-persona": {
      if (operation.name !== undefined) preset.persona.name = operation.name;
      if (operation.prompt !== undefined) {
        preset.persona.prompt = operation.prompt;
      } else if (operation.promptReplacements !== undefined) {
        preset.persona.prompt = replaceUniqueSegments(
          preset.persona.prompt,
          operation.promptReplacements,
          "掌世者提示词"
        );
      }
      if (operation.dialogue !== undefined) {
        preset.persona.dialogue = operation.dialogue.map((turn) => ({
          ...turn
        }));
      }
      return;
    }
    case "add-group": {
      const id = allocateId(
        "group",
        preset.groups.map((group) => group.id),
        operation.id,
        "部件组"
      );
      preset.groups.push({ id, name: operation.name, variants: [] });
      return;
    }
    case "update-group": {
      const index = preset.groups.findIndex(
        (group) => group.id === operation.groupId
      );
      if (index < 0) {
        throw new Error(`部件组「${operation.groupId}」不存在。`);
      }
      if (operation.name !== undefined) {
        preset.groups[index]!.name = operation.name;
      }
      if (operation.move !== undefined) {
        const target = operation.move === "up" ? index - 1 : index + 1;
        if (target < 0) {
          throw new Error(
            `部件组「${preset.groups[index]!.name}」已在首位，无法上移。`
          );
        }
        if (target >= preset.groups.length) {
          throw new Error(
            `部件组「${preset.groups[index]!.name}」已在末位，无法下移。`
          );
        }
        const [item] = preset.groups.splice(index, 1);
        preset.groups.splice(target, 0, item!);
      }
      return;
    }
    case "remove-group": {
      const index = preset.groups.findIndex(
        (group) => group.id === operation.groupId
      );
      if (index < 0) {
        throw new Error(`部件组「${operation.groupId}」不存在。`);
      }
      preset.groups.splice(index, 1);
      for (const mode of preset.modes) {
        delete mode.selection[operation.groupId];
      }
      return;
    }
    case "add-variant": {
      const group = preset.groups.find((item) => item.id === operation.groupId);
      if (!group) {
        throw new Error(`部件组「${operation.groupId}」不存在。`);
      }
      const id = allocateId(
        "variant",
        group.variants.map((variant) => variant.id),
        operation.id,
        `部件组「${group.name}」的版本`
      );
      group.variants.push({
        id,
        name: operation.name,
        content: operation.content ?? ""
      });
      return;
    }
    case "update-variant": {
      const group = preset.groups.find((item) => item.id === operation.groupId);
      if (!group) {
        throw new Error(`部件组「${operation.groupId}」不存在。`);
      }
      const variant = group.variants.find(
        (item) => item.id === operation.variantId
      );
      if (!variant) {
        throw new Error(
          `部件组「${group.name}」中不存在版本「${operation.variantId}」。`
        );
      }
      if (operation.name !== undefined) variant.name = operation.name;
      if (operation.content !== undefined) {
        variant.content = operation.content;
      } else if (operation.contentReplacements !== undefined) {
        variant.content = replaceUniqueSegments(
          variant.content,
          operation.contentReplacements,
          `版本「${variant.name}」正文`
        );
      }
      return;
    }
    case "remove-variant": {
      const group = preset.groups.find((item) => item.id === operation.groupId);
      if (!group) {
        throw new Error(`部件组「${operation.groupId}」不存在。`);
      }
      const index = group.variants.findIndex(
        (item) => item.id === operation.variantId
      );
      if (index < 0) {
        throw new Error(
          `部件组「${group.name}」中不存在版本「${operation.variantId}」。`
        );
      }
      group.variants.splice(index, 1);
      for (const mode of preset.modes) {
        if (mode.selection[operation.groupId] === operation.variantId) {
          delete mode.selection[operation.groupId];
        }
      }
      return;
    }
    case "add-mode": {
      const id = allocateId(
        "mode",
        preset.modes.map((mode) => mode.id),
        operation.id,
        "搭配"
      );
      const selection: Record<string, string | null> = {};
      if (operation.selection) {
        applySelectionChanges(preset, selection, operation.selection, false);
      }
      preset.modes.push({
        id,
        name: operation.name,
        instruction: operation.instruction ?? "",
        requiredInputs: operation.requiredInputs
          ? [...operation.requiredInputs]
          : [],
        selection
      });
      return;
    }
    case "update-mode": {
      const mode = preset.modes.find((item) => item.id === operation.modeId);
      if (!mode) {
        throw new Error(`搭配「${operation.modeId}」不存在。`);
      }
      if (operation.name !== undefined) mode.name = operation.name;
      if (operation.instruction !== undefined) {
        mode.instruction = operation.instruction;
      } else if (operation.instructionReplacements !== undefined) {
        mode.instruction = replaceUniqueSegments(
          mode.instruction,
          operation.instructionReplacements,
          `搭配「${mode.name}」说明`
        );
      }
      if (operation.requiredInputs !== undefined) {
        mode.requiredInputs = [...operation.requiredInputs];
      }
      if (operation.selectionPatch !== undefined) {
        applySelectionChanges(
          preset,
          mode.selection,
          operation.selectionPatch,
          true
        );
      }
      return;
    }
    case "remove-mode": {
      const index = preset.modes.findIndex(
        (item) => item.id === operation.modeId
      );
      if (index < 0) {
        throw new Error(`搭配「${operation.modeId}」不存在。`);
      }
      if (preset.modes.length <= 1) {
        throw new Error("至少需要保留一个搭配，不能删除最后一个搭配。");
      }
      preset.modes.splice(index, 1);
      return;
    }
    case "upsert-sample": {
      const sample = DwPresetSampleSchema.parse(operation.sample);
      const existingIndex = preset.samples.findIndex(
        (item) => item.name === sample.name
      );
      if (existingIndex >= 0) {
        preset.samples[existingIndex] = sample;
      } else {
        preset.samples.push(sample);
      }
      return;
    }
    case "remove-sample": {
      const index = preset.samples.findIndex(
        (item) => item.name === operation.name
      );
      if (index < 0) {
        throw new Error(`样例「${operation.name}」不存在。`);
      }
      preset.samples.splice(index, 1);
      return;
    }
  }
}

export function applyDwPresetPatchOperations(
  current: DwPreset,
  rawOperations: readonly DwPresetPatchOperation[]
): DwPreset {
  const operations = z
    .array(DwPresetPatchOperationSchema)
    .min(1, "至少需要提供一条修改操作。")
    .max(
      DW_PRESET_CHANGE_MAX_OPERATIONS,
      `单次最多提交 ${DW_PRESET_CHANGE_MAX_OPERATIONS} 条修改操作。`
    )
    .parse(rawOperations);
  const next = structuredClone(current);
  for (const operation of operations) {
    applySingleOperation(next, operation);
  }
  next.format = current.format;
  next.schemaVersion = current.schemaVersion;
  next.id = current.id;
  next.version = current.version;

  const validated = DwPresetSchema.safeParse(next);
  if (!validated.success) {
    const issue = validated.error.issues[0]!;
    const path = issue.path.length > 0 ? `${issue.path.join(".")}：` : "";
    throw new Error(`预设修改后不合法：${path}${issue.message}`);
  }
  if (JSON.stringify(current) === JSON.stringify(validated.data)) {
    throw new Error("预设内容没有变化，未生成审阅。");
  }
  return validated.data;
}

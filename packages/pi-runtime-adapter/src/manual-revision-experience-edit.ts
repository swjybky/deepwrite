import type { PromptLocale } from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { replaceText } from "./short-agent-tools/shared";
import { REPLACE_ALL_OVERWRITE_MODE } from "./writing-edit-guidance";

const MANUAL_REVISION_KIND = "manual_revision";
const text = Type.String({ maxLength: 10_000_000 });
const passage = Type.String({ minLength: 1 });

/** The subset of edit arguments that applies to this book's experience. */
const experienceEditParameters = Type.Object({
  content: Type.Optional(text),
  append: Type.Optional(text),
  insert: Type.Optional(
    Type.Object({
      anchor: passage,
      position: Type.Union([Type.Literal("before"), Type.Literal("after")]),
      text
    })
  ),
  replacements: Type.Optional(
    Type.Array(
      Type.Object({
        original_text: Type.Optional(passage),
        old_text: Type.Optional(passage),
        new_text: text
      }),
      { minItems: 1 }
    )
  ),
  overwrite_mode: Type.Optional(Type.Literal(REPLACE_ALL_OVERWRITE_MODE)),
  summary: Type.Optional(Type.String())
});

/** Whether an edit names the manual revision area instead of a document. */
export function isManualRevisionEdit(args: unknown): boolean {
  if (!isRecord(args)) return false;
  const { kind, id } = args;
  return (
    kind === MANUAL_REVISION_KIND ||
    (kind === undefined &&
      typeof id === "string" &&
      /^(?:manual_revision|mr_)/u.test(id.trim()))
  );
}

/** Lets the edit tool of short, script and WeMedia works name the experience. */
export function withExperienceEditSchema<
  T extends { description: string; inputSchema: Record<string, unknown> }
>(tool: T, locale: PromptLocale | undefined): T {
  const english = locale === "en-US";
  const properties = isRecord(tool.inputSchema.properties)
    ? tool.inputSchema.properties
    : {};
  const { kind } = properties;
  const byKind = isRecord(kind) && Array.isArray(kind.anyOf);
  const target = byKind
    ? `kind=${MANUAL_REVISION_KIND}, id=experience`
    : "id=manual_revision_experience";
  return {
    ...tool,
    description:
      tool.description +
      (english
        ? ` To change this book's Distilled Experience use ${target} (main agent only; no meta or document). Manual revision records are read-only.`
        : `修改本书沉淀经验用 ${target}（仅主智能体，不传 meta 或 document）；手搓修改记录只读。`),
    inputSchema: byKind
      ? {
          ...tool.inputSchema,
          properties: {
            ...properties,
            kind: {
              ...kind,
              anyOf: [
                ...(kind.anyOf as unknown[]),
                { type: "string", enum: [MANUAL_REVISION_KIND] }
              ]
            }
          }
        }
      : tool.inputSchema
  };
}

/** Applies one edit to the current experience and returns the full new text. */
export function applyExperienceEdit(
  args: unknown,
  current: string,
  locale: PromptLocale | undefined
): { content: string; summary: string } {
  const english = locale === "en-US";
  const fail = (en: string, zh: string) => new Error(english ? en : zh);
  const { id, meta, document, chapter_id } = isRecord(args) ? args : {};
  const target = typeof id === "string" ? id.trim() : "experience";
  if (target !== "experience" && target !== "manual_revision_experience")
    throw fail(
      "Manual revision records are read-only: they show what the author really changed. Only the Distilled Experience can be edited.",
      "手搓修改记录只读，它们是作者真实改稿的依据。只能修改本书沉淀经验。"
    );
  if (
    meta !== undefined ||
    document !== undefined ||
    chapter_id !== undefined ||
    !Check(experienceEditParameters, args)
  )
    throw fail(
      "Distilled Experience accepts content, append, insert or replacements only.",
      "本书沉淀经验只支持 content、append、insert 或 replacements。"
    );
  const { content, append, insert, replacements, overwrite_mode } = args;
  if (
    [content, append, insert, replacements].filter(
      (value) => value !== undefined
    ).length !== 1
  )
    throw fail(
      "Choose exactly one of content, append, insert or replacements.",
      "content、append、insert、replacements 必须且只能选择一种。"
    );
  let next: string;
  if (content !== undefined) {
    if (current.trim() && overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE)
      throw fail(
        "Read the full experience and set overwrite_mode=replace_all to replace it. Use replacements for local edits.",
        "整篇覆盖已有经验须先完整 read，再传 overwrite_mode=replace_all；局部修改请用 replacements。"
      );
    next = content;
  } else if (append !== undefined) next = current + append;
  else {
    const result = replaceText(
      { promptLocale: locale },
      current,
      insert
        ? [
            {
              original_text: insert.anchor,
              new_text:
                insert.position === "before"
                  ? insert.text + insert.anchor
                  : insert.anchor + insert.text
            }
          ]
        : replacements!.map(({ original_text, old_text, new_text }) => ({
            original_text: original_text ?? old_text ?? "",
            new_text
          }))
    );
    if (result.next === undefined) throw new Error(result.error);
    next = result.next;
  }
  if (!next.trim())
    throw fail(
      "Distilled Experience cannot be emptied.",
      "不能把本书沉淀经验清空。"
    );
  if (next === current) throw fail("No change.", "本书沉淀经验内容未变化。");
  return {
    content: next,
    summary:
      args.summary?.trim().slice(0, 1000) ||
      (english
        ? "Update this book's Distilled Experience."
        : "更新本书沉淀经验。")
  };
}

import { Type } from "typebox";
import { SHORT_WORKSPACE_FILE_MAX_CHARACTERS } from "@deepwrite/contracts";
import { defineTool, literalUnion } from "../short-agent-tools/schema";
import { replaceText } from "../short-agent-tools/shared";
import {
  overwriteModeParameter,
  REPLACE_ALL_OVERWRITE_MODE
} from "../writing-edit-guidance";
import {
  currentWeMediaWorkspace,
  propose,
  stageFile,
  type ToolContext
} from "./shared";

const text = Type.String({ maxLength: SHORT_WORKSPACE_FILE_MAX_CHARACTERS });
export function buildWeMediaEditTool(ctx: ToolContext) {
  const { english } = ctx;
  return defineTool({
    name: "edit",
    label: english ? "Edit stage" : "修改阶段",
    executionMode: "sequential",
    description: english
      ? "Choose exactly one of content (full replacement), append (verbatim), insert (unique anchor), replacements (unique original_text), or meta (title, description, move)."
      : "按阶段 id 修改，以下五项只选一项。content 全文覆盖、append 原样追加、insert 在唯一锚点前后插入、replacements 替换唯一原文、meta 修改名称、说明或顺序。",
    parameters: Type.Object(
      {
        kind: Type.Literal("stage"),
        id: Type.String({ minLength: 1 }),
        content: Type.Optional(text),
        append: Type.Optional(text),
        insert: Type.Optional(
          Type.Object(
            {
              anchor: Type.String({ minLength: 1 }),
              position: literalUnion(["before", "after"]),
              text
            },
            { additionalProperties: false }
          )
        ),
        replacements: Type.Optional(
          Type.Array(
            Type.Object(
              {
                original_text: Type.Optional(Type.String({ minLength: 1 })),
                old_text: Type.Optional(Type.String({ minLength: 1 })),
                new_text: text
              },
              { additionalProperties: false }
            ),
            { minItems: 1, maxItems: 100 }
          )
        ),
        meta: Type.Optional(
          Type.Object(
            {
              title: Type.Optional(
                Type.String({ minLength: 1, maxLength: 60 })
              ),
              description: Type.Optional(
                Type.String({ minLength: 1, maxLength: 2000 })
              ),
              move: Type.Optional(literalUnion(["up", "down"]))
            },
            { additionalProperties: false }
          )
        ),
        overwrite_mode: overwriteModeParameter(
          english
            ? "For nonempty content, read the full stage first and set replace_all."
            : "覆盖非空文稿须先完整 read，再传 replace_all。"
        ),
        summary: Type.Optional(Type.String({ maxLength: 1000 }))
      },
      { additionalProperties: false }
    ),
    execute: async (call, params, signal) => {
      const {
        id,
        content,
        append,
        insert,
        replacements,
        meta,
        overwrite_mode
      } = params;
      if (
        [content, append, insert, replacements, meta].filter(
          (value) => value !== undefined
        ).length !== 1 ||
        (overwrite_mode !== undefined && content === undefined) ||
        (meta && !Object.keys(meta).length) ||
        (replacements && !replacements.length)
      )
        throw new Error(
          english
            ? "Choose one edit operation. overwrite_mode requires content."
            : "请选择一项修改操作，overwrite_mode 仅与 content 配合使用。"
        );
      const stage = await stageFile(ctx, id, signal);
      let next = stage.content;
      if (content !== undefined) {
        const read = ctx.fullyRead.get(id);
        if (
          stage.content &&
          (overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE ||
            read?.revision !== stage.revision ||
            read.content !== stage.content)
        )
          throw new Error(
            english
              ? "Read the full current stage and set overwrite_mode=replace_all."
              : "覆盖已有内容须先完整 read 当前阶段，再传 overwrite_mode=replace_all。"
          );
        next = content;
      } else if (append !== undefined) next += append;
      else if (insert || replacements) {
        const changes = insert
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
            }));
        const result = replaceText(ctx.input, stage.content, changes);
        if (result.error) throw new Error(result.error);
        next = result.next!;
      }
      if (meta?.move) {
        const stages = currentWeMediaWorkspace(ctx.state).stages;
        const index = stages.findIndex((stage) => stage.id === id);
        if (!stages[index + (meta.move === "up" ? -1 : 1)])
          throw new Error(
            english
              ? "Stage is already at the boundary."
              : "阶段已位于列表边界。"
          );
      }
      if (next === stage.content && !meta)
        throw new Error(english ? "No change." : "阶段内容未变化。");
      return propose(
        ctx,
        call,
        {
          kind: "wemedia-stage-mutation",
          stageId: id,
          title: stage.title,
          beforeText: stage.content,
          text: next,
          baseRevision: stage.revision,
          ...(meta ? { meta } : {})
        },
        params.summary
      );
    }
  });
}

import { Type } from "typebox";
import {
  SHORT_WORKSPACE_FILE_MAX_CHARACTERS,
  WRITING_CONTEXT_MAX_CHARACTERS,
  writingContextCharacterCount
} from "@deepwrite/contracts";
import { defineTool, literalUnion } from "../short-agent-tools/schema";
import { replaceText } from "../short-agent-tools/shared";
import {
  overwriteModeParameter,
  REPLACE_ALL_OVERWRITE_MODE
} from "../writing-edit-guidance";
import {
  agentsMdFile,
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
      ? "Edit a stage (kind=stage, id required) or work context AGENTS.md (kind=agents_md, id optional). Choose exactly one of content (full replacement), append (verbatim), insert (unique anchor), replacements (unique original_text), or meta (stage only: title, description, move)."
      : "按 kind=stage（需传 id）修改阶段，或按 kind=agents_md（id 可省略）修改自媒体写作上下文（AGENTS.md）。五项只选一项：content 全文覆盖、append 原样追加、insert 在唯一锚点前后插入、replacements 替换唯一原文、meta（仅阶段支持）修改名称、说明或顺序。",
    parameters: Type.Object(
      {
        kind: literalUnion(["stage", "agents_md"]),
        id: Type.Optional(Type.String({ minLength: 1 })),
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
      let targetId: string;
      let targetFile: { title: string; content: string; revision: string };
      if (params.kind === "agents_md") {
        if (ctx.input.allowWritingContextEdit === false) {
          throw new Error(
            english
              ? "Subagents cannot edit work context (AGENTS.md). Report long-term preferences or conventions back to the main agent."
              : "子智能体无权修改自媒体写作上下文（AGENTS.md），请将需要长期记住的习惯或约定反馈给主智能体处理。"
          );
        }
        if (meta) {
          throw new Error(
            english
              ? "Work context (AGENTS.md) does not support meta edits."
              : "自媒体写作上下文（AGENTS.md）不支持 meta 修改。"
          );
        }
        if (id !== undefined) {
          const normalized = id.trim().toLowerCase();
          if (
            normalized !== "agents_md" &&
            normalized !== "agents-md" &&
            normalized !== "agents.md"
          ) {
            throw new Error(
              english
                ? "Work context id must be agents_md (or omit id)."
                : "自媒体写作上下文的 id 固定为 agents_md（也可省略不传）。"
            );
          }
        }
        targetId = "agents_md";
        targetFile = agentsMdFile(ctx);
      } else {
        if (!id?.trim()) {
          throw new Error(english ? "Specify a stage id." : "请指定阶段 id。");
        }
        targetId = id;
        targetFile = await stageFile(ctx, targetId, signal);
      }
      let next = targetFile.content;
      if (content !== undefined) {
        const read = ctx.fullyRead.get(targetId);
        if (
          targetFile.content &&
          (overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE ||
            read?.revision !== targetFile.revision ||
            read.content !== targetFile.content)
        )
          throw new Error(
            english
              ? "Read the full current target and set overwrite_mode=replace_all."
              : "覆盖已有内容须先完整 read 当前内容，再传 overwrite_mode=replace_all。"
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
        const result = replaceText(ctx.input, targetFile.content, changes);
        if (result.error) throw new Error(result.error);
        next = result.next!;
      }
      if (params.kind === "agents_md") {
        if (next === targetFile.content)
          throw new Error(english ? "No change." : "写作上下文内容未变化。");
        if (
          writingContextCharacterCount(next) > WRITING_CONTEXT_MAX_CHARACTERS
        ) {
          throw new Error(
            english
              ? `Work context (AGENTS.md) exceeds the ${WRITING_CONTEXT_MAX_CHARACTERS}-character limit.`
              : `自媒体写作上下文（AGENTS.md）超过 ${WRITING_CONTEXT_MAX_CHARACTERS} 字符上限。`
          );
        }
        return propose(
          ctx,
          call,
          {
            kind: "wemedia-writing-context-mutation",
            title: targetFile.title,
            beforeText: targetFile.content,
            text: next,
            baseRevision: targetFile.revision
          },
          params.summary
        );
      }
      if (meta?.move) {
        const stages = currentWeMediaWorkspace(ctx.state).stages;
        const index = stages.findIndex((item) => item.id === targetId);
        if (!stages[index + (meta.move === "up" ? -1 : 1)])
          throw new Error(
            english
              ? "Stage is already at the boundary."
              : "阶段已位于列表边界。"
          );
      }
      if (next === targetFile.content && !meta)
        throw new Error(english ? "No change." : "阶段内容未变化。");
      return propose(
        ctx,
        call,
        {
          kind: "wemedia-stage-mutation",
          stageId: targetId,
          title: targetFile.title,
          beforeText: targetFile.content,
          text: next,
          baseRevision: targetFile.revision,
          ...(meta ? { meta } : {})
        },
        params.summary
      );
    }
  });
}

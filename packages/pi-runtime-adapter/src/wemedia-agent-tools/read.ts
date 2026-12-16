import { executeManualRevisionRead } from "../manual-revision-read";
import { Type } from "typebox";
import { defineTool, literalUnion } from "../short-agent-tools/schema";
import { textResult } from "../short-agent-tools/shared";
import { currentWeMediaWorkspace, stageFile, type ToolContext } from "./shared";

const PAGE_SIZE = 50_000;
export function buildWeMediaReadTool(ctx: ToolContext) {
  const { english } = ctx;
  return defineTool({
    name: "read",
    label: english ? "Read article" : "读取自媒体文",
    description: english
      ? "For manual_revision use list, experience, latest or a record id. Read the enabled workspace directory or a stage by id. Pages are limited to 50000 characters. Only a complete read without offset or limit permits a full overwrite."
      : "manual_revision 配 list、experience、latest 或记录 id。读取 workspace 启用阶段目录或按 id 读取 stage。每次最多返回 50000 字符。仅不带 offset、limit 的完整读取允许全文覆盖。",
    parameters: Type.Object(
      {
        kind: literalUnion(["workspace", "stage", "manual_revision"]),
        id: Type.Optional(Type.String()),
        offset: Type.Optional(Type.Integer({ minimum: 0 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: PAGE_SIZE }))
      },
      { additionalProperties: false }
    ),
    execute: async (_call, params, signal) => {
      if (params.kind === "manual_revision")
        return textResult(
          await executeManualRevisionRead(
            ctx.input.manualRevisionReader,
            { ...params, signal },
            ctx.input.promptLocale
          )
        );
      const workspace = currentWeMediaWorkspace(ctx.state);
      if (params.kind === "workspace")
        return textResult(
          JSON.stringify(
            {
              id: workspace.id,
              title: workspace.title,
              genre: workspace.genre,
              activeStageId: workspace.activeStageId,
              projectRevision: workspace.projectRevision,
              stages: workspace.stages.map(
                ({ content: _content, ...stage }) => stage
              )
            },
            null,
            2
          )
        );
      const id = params.id ?? workspace.activeStageId;
      if (!id)
        throw new Error(english ? "Specify a stage id." : "请指定阶段 id。");
      const offset = params.offset ?? 0;
      const { title, content, revision, length } = await stageFile(
        ctx,
        id,
        signal,
        { offset, limit: Math.min(params.limit ?? PAGE_SIZE, PAGE_SIZE) }
      );
      const full =
        params.offset === undefined &&
        params.limit === undefined &&
        content.length === length;
      if (full) ctx.fullyRead.set(id, { revision, content });
      const end = offset + content.length;
      return textResult(
        [
          `${title} (id=${id}, revision=${revision}, length=${length})`,
          full
            ? ""
            : (english
                ? "Partial read, no overwrite permission."
                : "分段读取，不授予全文覆盖凭证。") +
              ` offset=${offset}` +
              (end < length ? `, next_offset=${end}` : ""),
          content
        ]
          .filter(Boolean)
          .join("\n")
      );
    }
  });
}

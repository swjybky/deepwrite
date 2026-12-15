import { Type } from "typebox";
import { isBuiltinWeMediaStageId } from "@deepwrite/contracts";
import { defineTool } from "../short-agent-tools/schema";
import { propose, stageFile, type ToolContext } from "./shared";

export function buildWeMediaDeleteTool(ctx: ToolContext) {
  const { english } = ctx;
  return defineTool({
    name: "delete",
    label: english ? "Delete stage" : "删除阶段",
    executionMode: "sequential",
    description: english
      ? "Propose deleting a custom stage only. Built-in stages cannot be deleted."
      : "仅可提案删除自定义阶段。禁止删除内置阶段。",
    parameters: Type.Object(
      {
        kind: Type.Literal("stage"),
        id: Type.String({ minLength: 1 }),
        summary: Type.Optional(Type.String({ maxLength: 1000 }))
      },
      { additionalProperties: false }
    ),
    execute: async (call, params, signal) => {
      const id = params.id.trim();
      if (isBuiltinWeMediaStageId(id))
        throw new Error(
          english
            ? `Built-in stage ${id} cannot be deleted.`
            : `内置阶段 ${id} 不可删除。`
        );
      const stage = await stageFile(ctx, id, signal);
      return propose(
        ctx,
        call,
        {
          kind: "wemedia-stage-deletion",
          stageId: id,
          title: stage.title,
          deletedText: stage.content,
          baseRevision: stage.revision
        },
        params.summary
      );
    }
  });
}

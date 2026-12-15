import { Type } from "typebox";
import { createId } from "@deepwrite/shared";
import { SHORT_WORKSPACE_FILE_MAX_CHARACTERS } from "@deepwrite/contracts";
import { defineTool } from "../short-agent-tools/schema";
import { propose, type ToolContext } from "./shared";

export function buildWeMediaCreateTool(ctx: ToolContext) {
  const { english } = ctx;
  return defineTool({
    name: "create",
    label: english ? "Create stage" : "新建阶段",
    executionMode: "sequential",
    description: english
      ? "Propose a custom stage for this article. Use its returned id for subsequent reads or edits."
      : "在当前作品末尾新建自定义阶段。返回的 id 可在本轮继续读取或修改。",
    parameters: Type.Object(
      {
        kind: Type.Literal("stage"),
        title: Type.String({ minLength: 1, maxLength: 60 }),
        description: Type.String({ minLength: 1, maxLength: 2000 }),
        content: Type.Optional(
          Type.String({ maxLength: SHORT_WORKSPACE_FILE_MAX_CHARACTERS })
        ),
        summary: Type.Optional(Type.String({ maxLength: 1000 }))
      },
      { additionalProperties: false }
    ),
    execute: async (call, params) =>
      propose(
        ctx,
        call,
        {
          kind: "wemedia-stage-creation",
          stageId: createId("stage"),
          title: params.title,
          description: params.description,
          content: params.content ?? ""
        },
        params.summary
      )
  });
}

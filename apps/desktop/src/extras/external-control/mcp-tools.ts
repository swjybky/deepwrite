import {
  EXTERNAL_CONTROL_TOOLS,
  externalControlToolInputJsonSchema
} from "@deepwrite/contracts/external-control";

export const MCP_SERVER_INSTRUCTIONS =
  "Operates the user's running DeepWrite writing app. Call get_app_status first; DeepWrite starts automatically when it is not running. Call restart_app if DeepWrite needs to restart; the bridge waits and reconnects automatically. For writing and planning, prefer run_agent so DeepWrite's own agent does the work; use the direct write and structure tools only when the user explicitly asks for that direct operation.";

export function listMcpTools() {
  return {
    tools: EXTERNAL_CONTROL_TOOLS.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: externalControlToolInputJsonSchema(tool),
      annotations: tool.annotations
    }))
  };
}

export function mcpToolResult(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
}

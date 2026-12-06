import {
  EXTERNAL_CONTROL_TOOLS,
  externalControlToolInputJsonSchema
} from "@deepwrite/contracts/external-control";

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

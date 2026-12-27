import type { LocalSdkRun } from "./local-agent-sdk";
type Role = LocalSdkRun["members"][number];

export function memberDisplayName(member: Role) {
  const display = member.description.split(" — ")[0]?.trim();
  return display || member.nativeName;
}

const READ_ONLY_LOCAL_TOOLS = new Set([
  "list",
  "read",
  "search",
  "graph_list",
  "graph_read",
  "query_book_ranks",
  "read_copy"
]);

export function isReadOnlyLocalTool(name: string): boolean {
  return READ_ONLY_LOCAL_TOOLS.has(name);
}

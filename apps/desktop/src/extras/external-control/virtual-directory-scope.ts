import {
  ExternalAgentRunSchema,
  ExternalListWorksResultSchema,
  ExternalListTrashResultSchema,
  type ExternalTrashRecord
} from "@deepwrite/contracts/external-control";
import { ExternalControlError } from "./errors";
import type { TrashStore } from "./trash-store";

const bookTools = new Set([
  "get_work",
  "get_catalog_structure",
  "get_long_structure",
  "preview_long_structure",
  "get_work_context",
  "get_work_bindings",
  "read_document",
  "search_text",
  "write_document",
  "manage_document",
  "create_catalog_item",
  "manage_catalog_structure",
  "create_long_item",
  "manage_long_structure",
  "restore_long_structure",
  "update_work_context",
  "update_work_bindings",
  "open_in_app",
  "run_agent"
]);
const shared = new Set([
  "list_libraries",
  "get_library",
  "read_entry",
  "write_entry",
  "manage_entry",
  "manage_library",
  "list_agent_teams",
  "save_agent_team",
  "manage_agent_team",
  "manage_team_preset_member",
  "list_presets",
  "save_preset",
  "manage_preset",
  "preset_test"
]);
function forbidden(): never {
  throw new ExternalControlError(
    "external.invalid_input",
    "Tool or target is outside the mapped work."
  );
}
function visible(record: ExternalTrashRecord, bookId: string) {
  if (record.kind === "section") return record.bookId === bookId;
  if (record.kind === "project")
    return record.domain === "material" || record.domain === "skill";
  return true;
}
export function safeProjection(value: unknown): string {
  return JSON.stringify(
    value,
    (key, item: unknown) =>
      /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|^token$|credential|secret|password|authorization|cookie)/iu.test(
        key
      )
        ? undefined
        : item,
    2
  );
}
export async function callScopedTool(
  tool: string,
  args: Record<string, unknown>,
  bookId: string,
  trash: TrashStore,
  call: (name: string, input: Record<string, unknown>) => Promise<unknown>
): Promise<unknown> {
  if (!bookId || (args.workId !== undefined && args.workId !== bookId))
    forbidden();
  if (tool === "list_works") {
    const { works } = ExternalListWorksResultSchema.parse(
      await call(tool, args)
    );
    return {
      works: works.filter((w) => w.id === bookId),
      unavailableWorkIds: []
    };
  }
  if (tool === "get_app_status") return call(tool, args);
  if (tool === "list_trash") {
    const ids = new Set(
      (await trash.list())
        .filter((record) => visible(record, bookId))
        .map((r) => r.id)
    );
    const { items } = ExternalListTrashResultSchema.parse(
      await call(tool, args)
    );
    return {
      items: items.filter((i) => ids.has(i.trashId) || i.kind === "preset")
    };
  }
  if (tool === "restore_trash_item") {
    const id = String(args.trashId);
    const record = await trash.get(id);
    if (!id.startsWith("preset:") && (!record || !visible(record, bookId)))
      forbidden();
    return call(tool, { trashId: id });
  }
  if (
    ["get_agent_run", "answer_agent_question", "stop_agent_run"].includes(tool)
  ) {
    const run = ExternalAgentRunSchema.parse(
      await call("get_agent_run", { runId: args.runId })
    );
    if (run.workId !== bookId) forbidden();
    if (tool === "get_agent_run") return run;
    const input = { ...args };
    delete input.workId;
    return call(tool, input);
  }
  if (shared.has(tool)) {
    // read_entry can address catalog documents by project id. Verify library membership first.
    if (tool === "read_entry")
      await call("get_library", { libraryId: args.libraryId });
    const value = await call(tool, args);
    return JSON.parse(safeProjection(value)) as unknown;
  }
  if (!bookTools.has(tool)) forbidden();
  if ((tool === "open_in_app" || tool === "run_agent") && args.libraryId)
    return call(tool, args);
  return call(tool, { ...args, workId: bookId });
}

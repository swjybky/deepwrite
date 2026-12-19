import {
  ExternalAgentRunSchema,
  ExternalSearchResultSchema,
  ExternalWorkDetailSchema,
  ExternalListWorksResultSchema,
  ExternalListTrashResultSchema,
  type ExternalTrashRecord
} from "@deepwrite/contracts/external-control";
import { ExternalControlError } from "./errors";
import { directoryLibraryTools } from "./virtual-directory-libraries";
import { isLongWorkId, isMysteryWorkId } from "./work-read-tools";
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
  "open_in_app",
  "run_agent"
]);
const sharedReads = new Set([
  "list_libraries",
  "get_library",
  "read_entry",
  "list_presets",
  "list_agent_teams"
]);
const contentEdits = new Set([
  "save_agent_team",
  "manage_team_preset_member",
  "save_preset"
]);

// The generated CLI and the trusted queue dispatcher share this allowlist.
export const virtualDirectoryTools = [
  ...bookTools,
  ...sharedReads,
  ...contentEdits,
  ...directoryLibraryTools,
  "get_app_status",
  "list_works",
  "list_trash",
  "restore_trash_item",
  "get_agent_run",
  "stop_agent_run"
];

function forbidden(): never {
  throw new ExternalControlError(
    "external.invalid_input",
    "Tool or target is outside the mapped work."
  );
}
function visible(record: ExternalTrashRecord, bookId: string) {
  if (record.kind === "section") return record.bookId === bookId;
  return (
    (record.kind === "entry" ||
      (record.kind === "project" &&
        (record.domain === "material" || record.domain === "skill"))) &&
    record.managementScope?.bookId === bookId
  );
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
  if (directoryLibraryTools.has(tool))
    return call(tool, { ...args, workId: bookId });
  if (contentEdits.has(tool)) return call(tool, args);
  if (
    [
      "preset_test",
      "manage_agent_team",
      "manage_preset",
      "create_team",
      "create_preset"
    ].includes(tool)
  )
    throw new ExternalControlError(
      "external.invalid_input",
      "Gemini APP 只支持增改已有预设和本书团队的内容。新建、删除或解绑请在 DeepWrite 客户端操作。"
    );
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
      items: items.filter((i) => ids.has(i.trashId))
    };
  }
  if (tool === "restore_trash_item") {
    const id = String(args.trashId);
    const record = await trash.get(id);
    if (!record || !visible(record, bookId)) forbidden();
    return call(tool, { trashId: id });
  }
  if (tool === "get_agent_run" || tool === "stop_agent_run") {
    const run = ExternalAgentRunSchema.parse(
      await call("get_agent_run", { runId: args.runId })
    );
    if (run.workId !== bookId || run.libraryId !== undefined) forbidden();
    return tool === "get_agent_run" ? run : call(tool, { runId: run.runId });
  }
  if (tool === "run_agent" && args.externalAgent !== undefined) forbidden();
  if (sharedReads.has(tool)) {
    // read_entry can address catalog documents by project id. Verify library membership first.
    if (tool === "read_entry")
      await call("get_library", { libraryId: args.libraryId });
    const value = await call(tool, args);
    return JSON.parse(safeProjection(value)) as unknown;
  }
  if (!bookTools.has(tool) || args.libraryId !== undefined) forbidden();
  const input = { ...args, workId: bookId };
  if (
    !isLongWorkId(bookId) &&
    !isMysteryWorkId(bookId) &&
    (tool === "get_work" ||
      tool === "search_text" ||
      (["read_document", "write_document", "manage_document"].includes(tool) &&
        args.documentId !== undefined))
  ) {
    // Old scripts may still have a document id from before the stage was disabled.
    const work = ExternalWorkDetailSchema.parse(
      await call("get_work", tool === "get_work" ? input : { workId: bookId })
    );
    const disabled = new Set(
      work.stages?.filter((s) => !s.enabled).map((s) => s.id)
    );
    if (tool === "get_work")
      return {
        ...work,
        documents: work.documents.filter((doc) => !disabled.has(doc.id))
      };
    if (tool === "search_text") {
      const result = ExternalSearchResultSchema.parse(await call(tool, input));
      return {
        ...result,
        hits: result.hits.filter((hit) => !disabled.has(hit.documentId))
      };
    }
    if (
      typeof args.documentId === "string" &&
      disabled.has(args.documentId.trim())
    )
      throw new ExternalControlError(
        "external.invalid_input",
        "该阶段未启用，Gemini APP 书籍同步不能读写。"
      );
  }
  return call(tool, input);
}

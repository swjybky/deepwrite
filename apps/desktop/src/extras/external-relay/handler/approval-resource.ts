import { sha256Hex } from "@deepwrite/shared/node";
import { ExternalControlError } from "../../external-control/errors";

type ReadTool = (
  name: string,
  args: Record<string, unknown>
) => Promise<unknown>;

// These mutations have no caller-supplied revision. Bind the displayed
// confirmation to a snapshot and check it again inside the shared write queue.
export async function snapshotApprovalResource(
  tool: string,
  args: Record<string, unknown>,
  read: ReadTool
) {
  let snapshot: () => Promise<unknown>;
  if ((tool === "manage_work" || tool === "manage_document") && args.workId) {
    snapshot = () => read("get_work", { workId: args.workId });
  } else if (
    (tool === "manage_library" || tool === "manage_entry") &&
    args.libraryId
  ) {
    snapshot = () => read("get_library", { libraryId: args.libraryId });
  } else if (
    (tool === "manage_agent_team" || tool === "manage_team_preset_member") &&
    args.teamId
  ) {
    snapshot = () => read("list_agent_teams", { teamId: args.teamId });
  } else if (tool === "manage_preset" && args.presetId) {
    snapshot = () => read("list_presets", { presetId: args.presetId });
  } else if (tool === "create_catalog_item") {
    snapshot = () => read("get_catalog_structure", { workId: args.workId });
  } else if (tool === "restore_long_structure" || tool === "create_long_item") {
    snapshot = () => read("get_long_structure", { workId: args.workId });
  } else if (tool === "restart_app") {
    snapshot = () => read("get_app_status", {});
  } else if (tool === "restore_trash_item") {
    snapshot = async () => {
      const list = (await read("list_trash", {})) as {
        items: { trashId: string }[];
      };
      const item = list.items.find((i) => i.trashId === args.trashId);
      if (!item)
        throw new ExternalControlError(
          "external.not_found",
          "The trash item is unavailable."
        );
      return item;
    };
  } else return;
  const digest = async () => sha256Hex(JSON.stringify(await snapshot()));
  const revision = await digest();
  return {
    revision,
    async recheck() {
      if ((await digest()) !== revision)
        throw new ExternalControlError(
          "external.stale_revision",
          "The approved target has changed."
        );
    }
  };
}

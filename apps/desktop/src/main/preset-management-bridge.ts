import {
  CommandEnvelopeSchema,
  DwPresetChangeAppliedResultSchema,
  DwPresetChangeReviewSchema,
  DwPresetListResultSchema,
  DwPresetSchema,
  applyDwPresetPatchOperations,
  createEnvelope,
  type AgentTeamCatalogSnapshot,
  type CommandEnvelope,
  type CommandResult,
  type DwPresetCoreInput
} from "@deepwrite/contracts";
import {
  authorizeMainInternalCommand,
  type MainInternalCommandActiveRun
} from "./internal-command-authorizer";
import { workspaceDwPresetDirectory } from "./ipc/dw-preset-commands";
import { rejectedResult } from "./ipc/errors";
import { presetChangeReviews } from "./preset-change-reviews";
import type { UtilityInternalCommandAuthorizationContext } from "./supervisor";

export interface PresetManagementBridgeDeps {
  activeRuns: ReadonlyMap<string, MainInternalCommandActiveRun>;
  teamSettings: () => Promise<
    Pick<AgentTeamCatalogSnapshot, "builtinSubagents">
  >;
  isDwPresetEnabled: () => Promise<boolean>;
  workspaceDirectory: () => Promise<string | null>;
  core: (command: CommandEnvelope) => Promise<CommandResult>;
  changed: (presetId: string) => void;
}

class BridgeRejection extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export async function handlePresetManagementCommand(
  context: UtilityInternalCommandAuthorizationContext,
  deps: PresetManagementBridgeDeps
): Promise<CommandResult | undefined> {
  const command = context.message.command;
  if (
    command.type !== "dwPreset.agentList" &&
    command.type !== "dwPreset.agentRead" &&
    command.type !== "dwPreset.agentPreviewChange" &&
    command.type !== "dwPreset.agentApplyChange"
  ) {
    return undefined;
  }

  try {
    if (authorizeMainInternalCommand(context, deps.activeRuns) !== true) {
      throw new BridgeRejection(
        "dw_preset.not_authorized",
        "预设管理操作未通过当前作品运行授权。"
      );
    }
    const [snapshot, dwPresetEnabled] = await Promise.all([
      deps.teamSettings(),
      deps.isDwPresetEnabled()
    ]);
    if (!snapshot.builtinSubagents.preset?.enabled) {
      throw new BridgeRejection(
        "dw_preset.tool_disabled",
        "预设管理工具已停用。"
      );
    }
    if (!dwPresetEnabled) {
      throw new BridgeRejection(
        "dw_preset.feature_disabled",
        "DW 预设尚未启用，请在设置中开启后再试。"
      );
    }
    const workspace = await deps.workspaceDirectory();
    if (!workspace) {
      throw new BridgeRejection(
        "dw_preset.no_workspace",
        "请先选择 DeepWrite 工作目录。"
      );
    }

    const directory = workspaceDwPresetDirectory(workspace);
    let sequence = 0;
    const core = async (operation: DwPresetCoreInput["operation"]) => {
      const result = await deps.core(
        CommandEnvelopeSchema.parse(
          createEnvelope(
            "dwPreset.core",
            { directory, operation },
            {
              id: `${command.id}-core-${++sequence}`,
              context: command.context
            }
          )
        )
      );
      if (result.status !== "accepted") {
        throw new BridgeRejection(result.error.code, result.error.message);
      }
      return result.payload;
    };

    let payload: unknown;
    if (command.type === "dwPreset.agentList") {
      payload = DwPresetListResultSchema.parse(await core({ type: "list" }));
    } else if (command.type === "dwPreset.agentRead") {
      payload = DwPresetSchema.parse(
        await core({ type: "get", id: command.payload.presetId })
      );
    } else if (command.type === "dwPreset.agentPreviewChange") {
      const current = DwPresetSchema.parse(
        await core({ type: "get", id: command.payload.presetId })
      );
      if (current.version !== command.payload.baseVersion) {
        throw new BridgeRejection(
          "dw_preset.version_conflict",
          "预设版本已变化，请重新读取后再生成审阅。"
        );
      }
      const after = applyDwPresetPatchOperations(
        current,
        command.payload.operations
      );
      payload = DwPresetChangeReviewSchema.parse({
        scope: command.payload.scope,
        presetId: current.id,
        baseVersion: current.version,
        summary: command.payload.summary,
        before: current,
        after
      });
    } else {
      const { reviewRequestId, ...change } = command.payload;
      presetChangeReviews.take(
        command.context.runId!,
        command.context.sessionId!,
        reviewRequestId,
        change
      );
      const current = DwPresetSchema.parse(
        await core({ type: "get", id: change.presetId })
      );
      if (
        current.version !== change.baseVersion ||
        JSON.stringify(current) !== JSON.stringify(change.before)
      ) {
        throw new BridgeRejection(
          "dw_preset.version_conflict",
          "预设已在别处被修改，本次审阅已失效，请重新读取后再修改。"
        );
      }
      const saved = DwPresetSchema.parse(
        await core({ type: "save", preset: change.after })
      );
      deps.changed(saved.id);
      payload = DwPresetChangeAppliedResultSchema.parse({
        presetId: saved.id,
        name: saved.name,
        version: saved.version
      });
    }

    return { status: "accepted", requestId: command.id, payload };
  } catch (error) {
    return rejectedResult(
      command.id,
      error instanceof BridgeRejection
        ? error.code
        : "dw_preset.preset_management_failed",
      error instanceof Error ? error.message : "管理 DW 预设失败。"
    );
  }
}

import {
  isNonLongExternalAgentWorkType,
  type AntigravityApi,
  type AntigravitySetupCommand,
  type AntigravitySetupState,
  type AntigravityUsageResult
} from "@deepwrite/contracts";
import { callCommand } from "./command";
import { desktopEvents } from "./desktop-events-api";

function setupCommand(
  type: AntigravitySetupCommand["type"],
  payload: unknown = {}
): Promise<AntigravitySetupState> {
  return callCommand<AntigravitySetupState>(
    type,
    payload,
    undefined,
    "cmd_antigravity"
  );
}

export const antigravity: AntigravityApi = {
  setupState: () => setupCommand("antigravity.setupState"),
  detect: () => setupCommand("antigravity.detect"),
  checkUpdate: () => setupCommand("antigravity.checkUpdate"),
  download: () => setupCommand("antigravity.download"),
  cancelDownload: () => setupCommand("antigravity.cancelDownload"),
  install: () => setupCommand("antigravity.install"),
  updateLocal: () => setupCommand("antigravity.updateLocal"),
  verifyAccount: () => setupCommand("antigravity.verifyAccount"),
  importAccount: (refreshToken) =>
    setupCommand("antigravity.account.import", { refreshToken }),
  switchAccount: (id) => setupCommand("antigravity.account.switch", { id }),
  removeAccount: (id) => setupCommand("antigravity.account.remove", { id }),
  login: {
    start: (input) =>
      callCommand(
        "antigravity.login.start",
        input ?? {},
        undefined,
        "cmd_antigravity"
      ),
    submit: (input) => setupCommand("antigravity.login.submit", input),
    cancel: (input) => setupCommand("antigravity.login.cancel", input)
  },
  catalog: (input) => setupCommand("antigravity.catalog", input),
  onSetupChanged: (listener) =>
    desktopEvents.events.subscribe((event) => {
      if (event.type === "antigravity.setupChanged") listener(event.payload);
    }),
  status: (refresh = false) =>
    callCommand(
      "antigravity.status",
      { refresh },
      undefined,
      "cmd_antigravity_status"
    ),
  usage: () =>
    callCommand<AntigravityUsageResult>(
      "antigravity.usage",
      {},
      undefined,
      "cmd_antigravity_usage"
    ),
  prepareWork: (workId, target) =>
    callCommand(
      "antigravity.prepareWork",
      isNonLongExternalAgentWorkType(target)
        ? { workId, workType: target }
        : { workId, longAgentId: target },
      undefined,
      "cmd_antigravity_prepare_work"
    ),
  runForVerification: (input) =>
    callCommand(
      "antigravity.runForVerification",
      input,
      undefined,
      "cmd_antigravity_verification_run"
    ),
  mappingChanges: (workId) =>
    callCommand(
      "antigravity.mappingChanges",
      { workId },
      undefined,
      "cmd_antigravity_mapping_changes"
    ),
  applyMappingWriteback: (workId, entries) =>
    callCommand(
      "antigravity.applyMappingWriteback",
      { workId, entries },
      undefined,
      "cmd_antigravity_mapping_writeback"
    )
};

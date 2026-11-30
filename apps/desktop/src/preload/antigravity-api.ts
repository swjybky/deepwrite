import {
  AntigravityMappingChangesSchema,
  AntigravityMappingResultSchema,
  AntigravityPrepareWorkInputSchema,
  AntigravityWritebackInputSchema,
  AntigravityWritebackResultSchema,
  AntigravityLoginStartResultSchema,
  AntigravitySetupStateSchema,
  AntigravityStatusSchema,
  AntigravityWorkInputSchema,
  createEnvelope,
  type AntigravityApi,
  type AntigravitySetupCommand
} from "@deepwrite/contracts";
import {
  AntigravityVerificationRunInputSchema,
  ExternalAgentRunSchema
} from "@deepwrite/contracts/external-control";
import { browserId, invokeCommand } from "./invoke";
import { desktopEvents } from "./desktop-events-api";

async function setupCommand(command: AntigravitySetupCommand) {
  return AntigravitySetupStateSchema.parse(await invokeCommand(command));
}

export const antigravity: AntigravityApi = {
  setupState: () =>
    setupCommand(
      createEnvelope(
        "antigravity.setupState",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  detect: () =>
    setupCommand(
      createEnvelope(
        "antigravity.detect",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  checkUpdate: () =>
    setupCommand(
      createEnvelope(
        "antigravity.checkUpdate",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  download: () =>
    setupCommand(
      createEnvelope(
        "antigravity.download",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  cancelDownload: () =>
    setupCommand(
      createEnvelope(
        "antigravity.cancelDownload",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  install: () =>
    setupCommand(
      createEnvelope(
        "antigravity.install",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  verifyAccount: () =>
    setupCommand(
      createEnvelope(
        "antigravity.verifyAccount",
        {},
        { id: browserId("cmd_antigravity") }
      )
    ),
  login: {
    async start() {
      return AntigravityLoginStartResultSchema.parse(
        await invokeCommand(
          createEnvelope(
            "antigravity.login.start",
            {},
            { id: browserId("cmd_antigravity") }
          )
        )
      );
    },
    submit: (input) =>
      setupCommand(
        createEnvelope("antigravity.login.submit", input, {
          id: browserId("cmd_antigravity")
        })
      ),
    cancel: (input) =>
      setupCommand(
        createEnvelope("antigravity.login.cancel", input, {
          id: browserId("cmd_antigravity")
        })
      )
  },
  catalog: (input) =>
    setupCommand(
      createEnvelope("antigravity.catalog", input, {
        id: browserId("cmd_antigravity")
      })
    ),
  onSetupChanged: (listener) =>
    desktopEvents.events.subscribe((event) => {
      if (event.type === "antigravity.setupChanged") listener(event.payload);
    }),
  async status(refresh = false) {
    const id = browserId("cmd_antigravity_status");
    return AntigravityStatusSchema.parse(
      await invokeCommand(
        createEnvelope("antigravity.status", { refresh }, { id })
      )
    );
  },
  async prepareWork(workId, longAgentId) {
    const id = browserId("cmd_antigravity_prepare_work");
    const payload = AntigravityPrepareWorkInputSchema.parse({
      workId,
      longAgentId
    });
    return AntigravityMappingResultSchema.parse(
      await invokeCommand(
        createEnvelope("antigravity.prepareWork", payload, { id })
      )
    );
  },
  async runForVerification(input) {
    const id = browserId("cmd_antigravity_verification_run");
    return ExternalAgentRunSchema.parse(
      await invokeCommand(
        createEnvelope(
          "antigravity.runForVerification",
          AntigravityVerificationRunInputSchema.parse(input),
          { id }
        )
      )
    );
  },
  async mappingChanges(workId) {
    const id = browserId("cmd_antigravity_mapping_changes");
    const payload = AntigravityWorkInputSchema.parse({ workId });
    return AntigravityMappingChangesSchema.parse(
      await invokeCommand(
        createEnvelope("antigravity.mappingChanges", payload, { id })
      )
    );
  },
  async applyMappingWriteback(workId, entries) {
    const id = browserId("cmd_antigravity_mapping_writeback");
    const payload = AntigravityWritebackInputSchema.parse({ workId, entries });
    return AntigravityWritebackResultSchema.parse(
      await invokeCommand(
        createEnvelope("antigravity.applyMappingWriteback", payload, { id })
      )
    );
  }
};

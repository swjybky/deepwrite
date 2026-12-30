import type { CommandEnvelope, CommandResult } from "@deepwrite/contracts";
import {
  prepareAntigravityLongWork,
  prepareAntigravityWork,
  resolveExternalWorkHardConstraints,
  type AntigravityUtilityRequest
} from "../antigravity";
import { AntigravityLoginError } from "../antigravity-login";
import {
  AntigravitySetupError,
  type AntigravitySetup
} from "../antigravity-setup";
import type { AcademicAgentConfigStore } from "../academic-agent-config-store";
import { nativeLocale } from "../native-i18n";
import type { LongAgentConfigStore } from "../long-agent-config-store";
import type { MysteryAgentConfigStore } from "../mystery-agent-config-store";
import type { WeMediaAgentConfigStore } from "../wemedia-agent-config-store";
import type { WorkspaceAgentConfigStore } from "../workspace-agent-config-store";
import { rejectedResult } from "./errors";

type VerificationInput = Extract<
  CommandEnvelope,
  { type: "antigravity.runForVerification" }
>["payload"];
type AntigravityCommandContext = {
  setup: AntigravitySetup;
  request: AntigravityUtilityRequest;
  requireWorkspaceAgentConfigStore: () => WorkspaceAgentConfigStore;
  requireLongAgentConfigStore: () => LongAgentConfigStore;
  requireWeMediaAgentConfigStore?: () => WeMediaAgentConfigStore;
  requireAcademicAgentConfigStore?: () => AcademicAgentConfigStore;
  requireMysteryAgentConfigStore?: () => MysteryAgentConfigStore;
  mainFrame: boolean;
  verificationAllowed: boolean;
  runForVerification: (input: VerificationInput) => Promise<unknown>;
};

export function rejectedAntigravityCommand(
  id: string,
  error: unknown
): CommandResult {
  if (error instanceof AntigravitySetupError)
    return rejectedResult(id, `antigravity.${error.reason}`, error.message);
  if (error instanceof AntigravityLoginError)
    return rejectedResult(
      id,
      `antigravity.login_${error.reason}`,
      error.message
    );
  return rejectedResult(
    id,
    "antigravity.operation_failed",
    "Antigravity 操作失败，请重试。"
  );
}

export async function handleAntigravitySetupCommand(
  {
    setup,
    request,
    requireWorkspaceAgentConfigStore,
    requireLongAgentConfigStore,
    requireWeMediaAgentConfigStore,
    requireAcademicAgentConfigStore,
    requireMysteryAgentConfigStore,
    mainFrame,
    verificationAllowed,
    runForVerification
  }: AntigravityCommandContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (
    !mainFrame &&
    command.type.startsWith("antigravity.") &&
    command.type !== "antigravity.runForVerification"
  ) {
    return rejectedResult(
      command.id,
      "antigravity.untrusted_frame",
      "Antigravity 操作仅允许从应用主界面发起。"
    );
  }
  const accepted = (payload: unknown): CommandResult => ({
    status: "accepted",
    requestId: command.id,
    payload
  });
  try {
    switch (command.type) {
      case "antigravity.setupState":
        return accepted(await setup.setupState());
      case "antigravity.detect":
        return accepted(await setup.detect());
      case "antigravity.checkUpdate":
        return accepted(await setup.checkUpdate());
      case "antigravity.download":
        return accepted(await setup.download());
      case "antigravity.cancelDownload":
        return accepted(await setup.cancelDownload());
      case "antigravity.install":
        return accepted(await setup.install());
      case "antigravity.updateLocal":
        return accepted(await setup.updateLocal());
      case "antigravity.verifyAccount":
        return accepted(await setup.verifyAccount());
      case "antigravity.account.import":
        return accepted(
          await setup.importAccount(command.payload.refreshToken)
        );
      case "antigravity.account.switch":
        return accepted(await setup.switchAccount(command.payload.id));
      case "antigravity.account.remove":
        return accepted(await setup.removeAccount(command.payload.id));
      case "antigravity.login.start":
        return accepted(await setup.startLogin(command.payload.isolated));
      case "antigravity.login.submit":
        return accepted(
          setup.submitLogin(command.payload.loginId, command.payload.code)
        );
      case "antigravity.login.cancel":
        return accepted(await setup.cancelLogin(command.payload.loginId));
      case "antigravity.catalog":
        return accepted(await setup.catalog(command.payload.mode));
      case "antigravity.status":
        return accepted(
          await setup.legacyStatus(command.payload.refresh === true)
        );
      case "antigravity.usage":
        return accepted(await setup.usage());
      case "antigravity.prepareWork": {
        setup.requireEnabled();
        const { workId, longAgentId } = command.payload;
        if (longAgentId) {
          return accepted(
            await prepareAntigravityLongWork(
              request,
              workId,
              await requireLongAgentConfigStore().resolve(longAgentId),
              nativeLocale()
            )
          );
        }
        const workType = command.payload.workType ?? "short";
        if (workType === "wemedia" && !requireWeMediaAgentConfigStore) {
          throw new Error("自媒体智能体设置存储尚未初始化。");
        }
        if (workType === "academic" && !requireAcademicAgentConfigStore) {
          throw new Error("学术智能体设置存储尚未初始化。");
        }
        if (workType === "mystery" && !requireMysteryAgentConfigStore) {
          throw new Error("剧本杀智能体设置存储尚未初始化。");
        }
        const profile =
          workType === "wemedia"
            ? await requireWeMediaAgentConfigStore!().resolve("wemedia")
            : workType === "academic"
              ? await requireAcademicAgentConfigStore!().resolve("academic")
              : workType === "mystery"
                ? await requireMysteryAgentConfigStore!().resolve("mystery")
                : workType === "script"
                  ? await requireWorkspaceAgentConfigStore().resolve(
                      "script",
                      "script"
                    )
                  : await requireWorkspaceAgentConfigStore().resolve(
                      "short",
                      "short"
                    );
        const hardConstraints = await resolveExternalWorkHardConstraints(
          request,
          workType,
          workId
        );
        return accepted(
          await prepareAntigravityWork(
            request,
            workId,
            profile,
            nativeLocale(),
            undefined,
            workType,
            hardConstraints
          )
        );
      }
      case "antigravity.runForVerification":
        setup.requireEnabled();
        if (!verificationAllowed || !mainFrame)
          return rejectedResult(
            command.id,
            "antigravity.verification_only",
            "仅可在验证实例中使用。"
          );
        await setup.validateSelection(command.payload.externalAgent);
        return accepted(await runForVerification(command.payload));
      default:
        return undefined;
    }
  } catch (error) {
    return rejectedAntigravityCommand(command.id, error);
  }
}

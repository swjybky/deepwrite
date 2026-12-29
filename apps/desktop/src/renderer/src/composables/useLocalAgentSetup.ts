import { isLocalSdk, localNames } from "./localAgentProviders";
import { externalThoughtOption } from "./thinkingLabels";
import { computed, shallowRef, watch } from "vue";
import type {
  ExternalAgentSelection,
  LocalAgentAction,
  LocalAgentAccountAction,
  LocalAgentProvider,
  LocalAgentState
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator, registerFeatureMessages } from "../i18n";
import { getErrorCode } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import type { PopupSelectOption } from "../types/popupSelect";
import type { AgentConversationController } from "./useAgentConversation";

export const localAgentT = registerFeatureMessages("localWritingAgent", {
  "zh-CN": {
    intro:
      "复用本机 {name} 和已有登录。发送时，服务商会收到所需的作品片段、资料和对话，用量计入当前账号。",
    enable: "在短篇、剧本、自媒体和长篇中使用 {name}",
    hint: "在对话的模型选择器中显示 {name}。自动加载当前作品绑定的素材、技能和团队。",
    proxy:
      "检测、查询模型和额度、写作时使用系统代理。关闭后，DeepWrite 不注入代理。",
    account: "{name} 账号",
    current: "本机账号",
    choose: "选择已有程序",
    automatic: "恢复自动查找",
    guide: "官方安装说明",
    login: "登录方式",
    loginHint: "请在终端运行 {command}，完成后重新检测。",
    refresh: "刷新模型",
    update: "更新 {name}",
    updating: "正在更新 {name}…",
    addAccount: "添加账号",
    switchAccount: "切换账号",
    removeAccount: "移除账号",
    confirm: "确认并重新检测",
    disabled: "已关闭",
    ready: "使用中",
    offline: "暂时无法连接，请检查网络后再试。",
    timeout: "本机程序响应超时，请重新检测。",
    incompatible: "程序版本或运行环境不兼容。",
    missing: "未找到可用程序。",
    signed_out: "未登录",
    restricted: "当前账号、计费方式或本机配置不支持安全接入。",
    claudeVerified: "沿用本机 Claude.ai 订阅 · {time} 验证",
    weeklyScoped: "{name} 每周剩余额度",
    claudeQuotaMissing: "Claude Code 未返回订阅额度",
    claudeQuotaDisabled:
      "本机已关闭 Claude Code 的非必要网络请求，因此无法查询订阅额度。",
    claudeQuotaHelp:
      "暂未取得订阅额度。可稍后刷新，或在 Claude Code 中输入 /usage 查看。",
    claudeSignedOut:
      "本机 Claude Code 尚未登录。请在 Claude Code 中登录后重新检测。",
    claudeUnverified:
      "已检测到 Claude.ai 登录，但无法核对账号、计费来源或运行配置。请检查本机 Claude Code 后重新检测。",
    unavailable: "无法验证本机程序。",
    unknown: "尚未检测",
    modelUnavailable: "当前模型不可用",
    changed: "账号或程序已变更，请核对后确认。",
    blocked: "请到「设置 → 外部提供商」中检测 {name}，或改选可用模型。",
    busy: "操作未完成，请等本轮结束后重试。",
    count: "{count} 个",
    image: "本机智能体暂不支持图片附件。"
  },
  "en-US": {
    intro:
      "Use your installed {name} and existing sign-in. Relevant work, reference material and chat content go to the selected provider. Usage is billed to your current account.",
    enable: "Use {name} for short fiction, scripts, WeMedia and novels",
    hint: "Show {name} in the model picker. Load the current work’s materials, skills and team automatically.",
    proxy:
      "Use the system proxy for account checks, models, plan limits and writing. Turn off to stop DeepWrite from supplying a proxy.",
    account: "{name} account",
    current: "Local account",
    choose: "Select installed program",
    automatic: "Find automatically",
    guide: "Official setup guide",
    login: "Sign-in help",
    loginHint: "Run {command} in a terminal, then check again.",
    refresh: "Refresh models",
    update: "Update {name}",
    updating: "Updating {name}…",
    addAccount: "Add account",
    switchAccount: "Switch account",
    removeAccount: "Remove account",
    confirm: "Confirm and recheck",
    disabled: "Disabled",
    ready: "In use",
    offline: "Could not connect. Check your network and retry.",
    timeout: "The local program timed out. Check again.",
    incompatible: "Incompatible CLI or environment.",
    missing: "No compatible installation found.",
    signed_out: "Signed out",
    restricted:
      "The current account, billing method or local configuration cannot be used safely.",
    claudeVerified: "Using your local Claude.ai subscription · Verified {time}",
    weeklyScoped: "{name} weekly limit remaining",
    claudeQuotaMissing: "Claude Code did not return plan limits",
    claudeQuotaDisabled:
      "Plan limits are unavailable because nonessential Claude Code traffic is disabled on this computer.",
    claudeQuotaHelp:
      "Plan limits are unavailable. Refresh later or run /usage in Claude Code.",
    claudeSignedOut:
      "Sign in through Claude Code on this computer, then check again.",
    claudeUnverified:
      "Claude.ai is signed in, but DeepWrite could not verify the account, billing source or settings. Check your local Claude Code setup and try again.",
    unavailable: "Could not verify the local program.",
    unknown: "Not checked yet",
    modelUnavailable: "Model unavailable",
    changed: "The program or account changed. Review and confirm.",
    blocked:
      "Check {name} in Settings → External providers or choose an available model.",
    busy: "Please retry after the current operation finishes.",
    count: "{count} available",
    image: "Local agents do not yet accept images."
  }
});

export { isLocalSdk, localNames } from "./localAgentProviders";
export const piSettingsT = createScopedTranslator("components.settingsPage.pi");

function setupError(cause: unknown) {
  switch (getErrorCode(cause)) {
    case "local_agent.cancelled":
      return;
    case "local_agent.auth":
      return piSettingsT("reuseFailed");
    case "local_agent.login":
      return piSettingsT("loginFailed");
    case "local_agent.network":
      return localAgentT("offline");
    case "local_agent.update":
      return piSettingsT("updateFailed");
    case "local_agent.install":
      return piSettingsT("installFailed");
    default:
      return localAgentT("busy");
  }
}

function createSetup(provider: LocalAgentProvider) {
  const state = shallowRef<LocalAgentState>();
  const operation = shallowRef<LocalAgentAction | LocalAgentAccountAction>();
  const pending = computed(() => Boolean(operation.value));
  async function change(action: LocalAgentAction) {
    const api = deepwriteApi()?.localAgent;
    if (!api) return;
    if (action === "cancel-login") {
      if (operation.value !== "login-chatgpt") return;
      operation.value = "cancel-login";
      try {
        await api.setup(provider, action);
      } catch {
        if (operation.value === "cancel-login")
          operation.value = "login-chatgpt";
      }
      return;
    }
    if (pending.value) return;
    operation.value = action;
    try {
      state.value = await api.setup(provider, action);
      if (action === "reuse-codex-auth")
        uiMessage.success(piSettingsT("reused"));
      if (action === "login-chatgpt")
        uiMessage.success(piSettingsT("loggedIn"));
    } catch (cause) {
      const message =
        provider === "pi" ? setupError(cause) : localAgentT("busy");
      if (action !== "state" && message) uiMessage.error(message);
    } finally {
      operation.value = undefined;
    }
  }
  async function manageAccount(
    action: LocalAgentAccountAction,
    id?: string
  ): Promise<void> {
    const api = deepwriteApi()?.localAgent;
    if (!api || pending.value) return;
    operation.value = action;
    try {
      state.value = await api.account(provider, action, id);
      if (provider === "codex" && setups.pi.state.value?.enabled)
        void setups.pi.change("state");
    } catch {
      uiMessage.error(localAgentT("busy"));
    } finally {
      operation.value = undefined;
    }
  }
  return { provider, state, pending, operation, change, manageAccount };
}
const setups = {
  codex: createSetup("codex"),
  "claude-code": createSetup("claude-code"),
  pi: createSetup("pi")
} satisfies Record<LocalAgentProvider, ReturnType<typeof createSetup>>;
export function useLocalAgentSetup(provider: LocalAgentProvider) {
  const setup = setups[provider];
  if (!setup.state.value) void setup.change("state");
  return setup;
}
export function localSelectedModel(selection: ExternalAgentSelection) {
  if (!isLocalSdk(selection.provider)) return;
  const state = setups[selection.provider].state.value;
  if (state?.state !== "ready") return;
  return state.models.find(
    (model) =>
      model.id === selection.model &&
      (!selection.thoughtLevel ||
        model.thoughtLevels.some(
          (level) => level.id === selection.thoughtLevel
        ))
  );
}
const optionId = (provider: LocalAgentProvider, id: string) =>
  provider + ":" + id;
export function useLocalAgentPicker(
  work: () => string | undefined,
  conversation: () => AgentConversationController | null
) {
  watch(
    work,
    (id) => {
      if (id)
        for (const { provider } of Object.values(setups))
          useLocalAgentSetup(provider);
    },
    { immediate: true }
  );
  const selection = computed(() => {
    const agent = conversation()?.externalAgent.value;
    return work() && agent && isLocalSdk(agent.provider)
      ? { ...agent, provider: agent.provider }
      : undefined;
  });
  const model = computed(
    () => selection.value && localSelectedModel(selection.value)
  );
  const loading = computed(() =>
    Boolean(selection.value && setups[selection.value.provider].pending.value)
  );
  const disabled = computed(() =>
    Boolean(selection.value && (loading.value || !model.value))
  );
  const thoughtLevel = computed(
    () => selection.value?.thoughtLevel ?? model.value?.defaultThoughtLevel
  );
  const thoughtOptions = computed(
    () => model.value?.thoughtLevels.map(externalThoughtOption) ?? []
  );
  const modelOptions = computed<PopupSelectOption[]>(() =>
    !work()
      ? []
      : Object.values(setups).flatMap(({ provider, state }) => {
          const group = { key: provider, label: localNames[provider] };
          if (!state.value?.enabled) return [];
          if (state.value.state !== "ready")
            return [
              {
                value: optionId(provider, ""),
                label: localAgentT(state.value.state),
                group,
                disabled: true
              }
            ];
          return state.value.models.map(({ id, name }) => ({
            value: optionId(provider, id),
            label: name,
            group
          }));
        })
  );
  function select(value: string) {
    if (!work()) return false;
    for (const { provider, state } of Object.values(setups)) {
      const chosen = state.value?.models.find(
        (m) => optionId(provider, m.id) === value
      );
      if (chosen && state.value?.state === "ready") {
        conversation()?.selectExternalAgent({ provider, model: chosen.id });
        return true;
      }
    }
    return false;
  }
  function selectThought(value: string) {
    if (
      selection.value &&
      thoughtOptions.value.some((option) => option.value === value)
    )
      conversation()?.selectExternalAgent({
        ...selection.value,
        thoughtLevel: value
      });
  }
  return {
    selection,
    model,
    loading,
    disabled,
    modelOptions,
    thoughtOptions,
    thoughtLevel,
    select,
    selectThought,
    option: computed(
      () =>
        selection.value &&
        optionId(selection.value.provider, selection.value.model)
    )
  };
}

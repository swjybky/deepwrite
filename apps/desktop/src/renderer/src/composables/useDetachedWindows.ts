import { stageChatDrafts } from "../features/chat-assistant/chatDraftTransfer";
import { nextTick, onScopeDispose, shallowRef, watch } from "vue";
import type {
  DetachedWindowKey,
  DetachedWindowSummary,
  DetachedMainAction,
  GeneralSettings,
  DetachedEvent,
  MoreFeatureId
} from "@deepwrite/contracts";
import { MORE_FEATURE_IDS } from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import {
  createScopedTranslator,
  ensureLocaleLoaded,
  locale,
  resolveAppLocale,
  setAppLanguage
} from "../i18n";
import { uiMessage } from "../ui-feedback";
import { useLayoutStore } from "../stores/layoutStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useConversationStore } from "../stores/conversationStore";
import { conversationHistoryPersistenceKey } from "../utils/conversationPersistence";
import type {
  ChatAssistantSeed,
  PendingChatAssistantSeed,
  useChatAssistant
} from "../features/chat-assistant/useChatAssistant";
import type { WorkspaceFeatureHostCoordinator } from "./workspaceFeatureHostTypes";
import { useAppearance } from "./useAppearance";
import {
  hasDetachedDraft,
  prepareDetachedClose,
  prepareChatTransfer,
  selectDetachedTeam
} from "./useDetachedDraft";
import type { SidebarControl } from "./sidebarControl";

const t = createScopedTranslator("components.leftSidebar");
const windows = shallowRef<DetachedWindowSummary[]>([]);
const chatKey = "more-feature:chat-assistant";
export const detachedChatSeed = shallowRef<PendingChatAssistantSeed | null>(
  null
);
const api = () => deepwriteApi()?.detachedWindow;
const isDetached = (key: DetachedWindowKey) =>
  windows.value.some((item) => item.key === key);
const isPinned = (key: DetachedWindowKey) =>
  windows.value.some((item) => item.key === key && item.alwaysOnTop);
const failed = () => uiMessage.error(t("windowFailed"));
let beforeOpen:
  | ((key: DetachedWindowKey) => Promise<{ allow: boolean; teamId?: string }>)
  | undefined;
const opening = new Set<DetachedWindowKey>();

async function openDetached(key: DetachedWindowKey): Promise<void> {
  if (opening.has(key)) return;
  opening.add(key);
  try {
    if (isDetached(key) && (await api()?.command({ type: "focus", key })))
      return;
    const result = await beforeOpen?.(key);
    if (!result?.allow) return;
    if (!(await api()?.command({ type: "open", key, teamId: result.teamId })))
      failed();
  } catch {
    failed();
  } finally {
    opening.delete(key);
  }
}
async function returnToMain(key: DetachedWindowKey): Promise<void> {
  try {
    await api()?.command({ type: "return", key });
  } catch {
    failed();
  }
}
async function setPinned(
  key: DetachedWindowKey,
  pinned: boolean
): Promise<void> {
  try {
    if (!(await api()?.command({ type: "pin", key, pinned }))) failed();
  } catch {
    failed();
  }
}
export function useDetachedWindows() {
  return { isDetached, isPinned, openDetached, returnToMain, setPinned };
}
export async function requestMain(
  action: DetachedMainAction
): Promise<boolean> {
  try {
    return (await api()?.command({ type: "main", action })) ?? false;
  } catch {
    failed();
    return false;
  }
}

interface MainHost {
  sidebar: SidebarControl;
  featureHost: WorkspaceFeatureHostCoordinator;
  chat: ReturnType<typeof useChatAssistant>;
  syncGeneralSettings(settings: GeneralSettings): void;
  action(action: DetachedMainAction): Promise<boolean>;
}
function featureKey(id: MoreFeatureId | "agent-teams"): DetachedWindowKey {
  return id === "agent-teams" ? id : `more-feature:${id}`;
}
function installMainHost(host: MainHost) {
  const layout = useLayoutStore();
  const settings = useSettingsStore();
  const conversations = useConversationStore();
  const { chat, featureHost } = host;
  beforeOpen = async (key) => {
    if (key === chatKey) {
      const keys = [...conversations.controllers.keys()].filter((id) =>
        id.startsWith("chat-assistant:")
      );
      if (
        keys.some((id) => {
          const controller = conversations.controllerForKey(id);
          return (
            controller?.isBusy.value ||
            controller?.activeRunId.value ||
            controller?.hasPendingEditReview.value
          );
        })
      ) {
        uiMessage.warning(t("chatBusy"));
        return { allow: false };
      }
      if (!(await prepareChatTransfer())) return { allow: false };
      await Promise.all(
        keys.map((id) =>
          conversations.flushPersistence(conversationHistoryPersistenceKey(id))
        )
      );
      stageChatDrafts(conversations.controllers);
      chat.minimize();
      await nextTick();
      for (const id of keys) {
        const history = conversationHistoryPersistenceKey(id);
        await conversations.flushPersistence(history);
        conversations.removeController(id, { clearPersistence: false });
        conversations.invalidatePersistenceCache(history);
      }
    }
    const active = layout.activePrimaryFeature;
    if (active && active !== "directory" && featureKey(active) === key)
      return prepareDetachedClose();
    return { allow: true };
  };
  onScopeDispose(() => {
    beforeOpen = undefined;
  });
  watch(
    () => settings.generalSettings.sidebarVisibility,
    ({ dwPresets, agentTeams }, previous) => {
      const hidden =
        (previous.dwPresets &&
          !dwPresets &&
          layout.workspaceMainView === "dw-preset-workbench") ||
        (previous.agentTeams &&
          !agentTeams &&
          layout.workspaceMainView === "agent-team");
      if (hidden && !hasDetachedDraft()) featureHost.showConversation();
    }
  );
  watch([windows, () => layout.activePrimaryFeature], () => {
    const active = layout.activePrimaryFeature;
    if (active && active !== "directory" && isDetached(featureKey(active)))
      featureHost.showConversation();
    if (isDetached(chatKey)) chat.minimize();
  });
}

export function openWorkspaceChat(
  chat: MainHost["chat"],
  seed?: ChatAssistantSeed
) {
  if (isDetached(chatKey)) {
    void api()?.command({ type: "focus", key: chatKey, seed }).catch(failed);
  } else chat.open(seed);
}

async function restore(
  host: MainHost,
  event: Extract<DetachedEvent, { type: "returned" }>
) {
  const { featureHost: features } = host;
  if (useLayoutStore().currentView === "settings") features.closeSettings();
  if (event.key === "agent-teams") {
    await features.openAgentTeams();
    selectDetachedTeam(event.teamId);
    return;
  }
  const id = MORE_FEATURE_IDS.find((id) => featureKey(id) === event.key);
  switch (id) {
    case "chat-assistant":
      return host.chat.open();
    case "skill-marketplace":
      return features.openMarketplace();
    case "agent-team-marketplace":
      return features.openAgentTeamMarketplace();
    case "rank-radar":
      return features.openRankRadar();
    case "device-sync":
      return features.openDeviceSync();
    case "cloud-backup":
      return features.openCloudBackup();
    case "zhuque-detection":
      return features.openZhuqueDetection();
    case "dw-preset-workbench":
      return features.openDwPresetWorkbench();
    default:
      if (id) await features.openWorkspaceDialog(id);
  }
}

export function useWindowSync(host?: MainHost) {
  const bridge = api();
  if (!bridge) return;
  const settings = useSettingsStore();
  const appearance = useAppearance();
  if (host) installMainHost(host);
  let teamRevision = 0,
    languageRevision = 0,
    stateReceived = false;
  let previousPrompt = "";
  async function receive(event: DetachedEvent) {
    switch (event.type) {
      case "detachedWindows.stateChanged":
        stateReceived = true;
        windows.value = event.windows;
        break;
      case "sidebar.toggle":
        if (host)
          host.sidebar.setVisible(event.id, !host.sidebar.visibility[event.id]);
        break;
      case "generalSettings.changed": {
        if (host) return host.syncGeneralSettings(event.settings);
        const revision = ++languageRevision;
        settings.markLoaded("general", event.settings);
        const { language } = event.settings;
        await ensureLocaleLoaded(
          resolveAppLocale(language, navigator.language)
        );
        if (revision !== languageRevision) return;
        setAppLanguage(language, navigator.language);
        document.documentElement.lang = locale.value;
        document.documentElement.dataset.appLanguage = language;
        break;
      }
      case "appearance.changed":
        await appearance.whenReady();
        await appearance.applyDesktopSettings(event.settings);
        break;
      case "agentTeamCatalog.changed": {
        const revision = ++teamRevision;
        const snapshot = await deepwriteApi()?.agentTeams.list();
        if (snapshot && teamRevision === revision)
          settings.markLoaded("agentTeams", snapshot);
        break;
      }
      case "chatSeed":
        detachedChatSeed.value = { ...event.seed, previousPrompt };
        previousPrompt = event.seed.prompt;
        break;
      case "returned":
        if (host) await restore(host, event);
        break;
      case "main":
      case "prepareClose": {
        let result: { allow: boolean; teamId?: string } = { allow: false };
        try {
          if (event.type === "prepareClose")
            result = await prepareDetachedClose();
          else if (host) result = { allow: await host.action(event.action) };
        } finally {
          await bridge?.command({
            type: "response",
            requestId: event.requestId,
            ...result
          });
        }
        break;
      }
    }
  }
  onScopeDispose(
    bridge.subscribe((event) => {
      void receive(event).catch(failed);
    })
  );
  void bridge
    .list()
    .then((list) => {
      if (!stateReceived) windows.value = list;
    })
    .catch(failed);
}

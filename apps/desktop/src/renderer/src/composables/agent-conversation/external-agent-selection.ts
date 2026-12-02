import { computed, ref, type Ref } from "vue";
import type { ExternalAgentSelection } from "@deepwrite/contracts/renderer";
import { optionalUiStorage } from "../../utils/uiStorage";

function sessionSelectionKey(sessionId: string): string {
  return `antigravity-session:${sessionId}`;
}

function readSelection(key: string): ExternalAgentSelection | undefined {
  try {
    const raw = optionalUiStorage()?.getItem(key);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<ExternalAgentSelection> | null;
    if (
      (value?.provider !== "antigravity" &&
        value?.provider !== "official-agent") ||
      typeof value.model !== "string" ||
      !value.model ||
      value.model.length > 200
    )
      return undefined;
    return {
      provider: value.provider,
      model: value.model,
      ...(typeof value.thoughtLevel === "string" &&
      value.thoughtLevel.length <= 80 &&
      value.thoughtLevel
        ? { thoughtLevel: value.thoughtLevel }
        : {})
    };
  } catch {
    return undefined;
  }
}

function writeSelection(
  key: string,
  selection: ExternalAgentSelection | undefined
) {
  try {
    const storage = optionalUiStorage();
    if (selection) storage?.setItem(key, JSON.stringify(selection));
    else storage?.removeItem(key);
  } catch {
    // The current conversation can still use its in-memory selection.
  }
}

export function useExternalAgentSelection(
  sessionId: Ref<string>,
  workId?: string
) {
  const workKey = workId ? `antigravity-work:${workId}` : undefined;
  const values = ref(new Map<string, ExternalAgentSelection | undefined>());
  const externalAgent = computed(() =>
    values.value.has(sessionId.value)
      ? values.value.get(sessionId.value)
      : readSelection(sessionSelectionKey(sessionId.value))
  );
  function setSessionSelection(selection: ExternalAgentSelection | undefined) {
    const session = sessionId.value;
    values.value.set(session, selection);
    writeSelection(sessionSelectionKey(session), selection);
  }
  function selectExternalAgent(selection: ExternalAgentSelection | undefined) {
    setSessionSelection(selection);
    if (workKey) writeSelection(workKey, selection);
  }
  function inheritExternalAgentForNewSession() {
    const selection = workKey ? readSelection(workKey) : undefined;
    if (selection) setSessionSelection(selection);
  }
  return {
    externalAgent,
    selectExternalAgent,
    inheritExternalAgentForNewSession
  };
}

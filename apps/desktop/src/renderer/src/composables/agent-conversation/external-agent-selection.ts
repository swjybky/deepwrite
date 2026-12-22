import { isLocalSdk } from "../localAgentProviders";
import { computed, ref, type Ref } from "vue";
import type { ExternalAgentSelection } from "@deepwrite/contracts/renderer";
import { optionalUiStorage } from "../../utils/uiStorage";

function sessionSelectionKey(sessionId: string): string {
  return `antigravity-session:${sessionId}`;
}

function normalizeSelection(
  value: Partial<ExternalAgentSelection> | null | undefined
): ExternalAgentSelection | undefined {
  if (
    (value?.provider !== "antigravity" &&
      value?.provider !== "official-agent" &&
      !isLocalSdk(value?.provider)) ||
    typeof value.model !== "string" ||
    !value.model.trim() ||
    value.model.length > 200
  ) {
    return undefined;
  }
  return {
    provider: value.provider,
    model: value.model.trim(),
    ...(typeof value.thoughtLevel === "string" &&
    value.thoughtLevel.length <= 80 &&
    value.thoughtLevel.trim()
      ? { thoughtLevel: value.thoughtLevel.trim() }
      : {})
  };
}

function readSelection(key: string): ExternalAgentSelection | undefined {
  try {
    const raw = optionalUiStorage()?.getItem(key);
    if (!raw) return undefined;
    return normalizeSelection(
      JSON.parse(raw) as Partial<ExternalAgentSelection> | null
    );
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

function hasWorkSelection(key: string): boolean {
  try {
    return typeof optionalUiStorage()?.getItem(key) === "string";
  } catch {
    return false;
  }
}

/** Keeps "back to a custom model" distinct from a work that never chose. */
function writeWorkSelection(
  key: string,
  selection: ExternalAgentSelection | undefined
) {
  try {
    optionalUiStorage()?.setItem(key, JSON.stringify(selection ?? null));
  } catch {
    // The current conversation can still use its in-memory selection.
  }
}

/**
 * Single source of truth for the conversation controller's execution-channel
 * selection. Persisted conversation records take precedence over legacy
 * `localStorage` keys; `localStorage` is retained only as a one-time legacy
 * read fallback and cross-restart default for brand-new empty works.
 */
export function useExternalAgentSelection(
  sessionId: Ref<string>,
  workId?: string,
  initialSessions?: readonly {
    sessionId: string;
    externalAgent?: ExternalAgentSelection | null | undefined;
  }[]
) {
  const workKey = workId ? `antigravity-work:${workId}` : undefined;
  const values = ref(new Map<string, ExternalAgentSelection | undefined>());
  let hasExplicitWorkSelection = false;
  let workSelection: ExternalAgentSelection | undefined;

  function hydrateSessionExternalAgent(
    targetSessionId: string,
    persisted: ExternalAgentSelection | null | undefined
  ): void {
    const normalized = normalizeSelection(persisted ?? undefined);
    if (persisted !== undefined) {
      values.value.set(targetSessionId, normalized);
      writeSelection(sessionSelectionKey(targetSessionId), normalized);
      return;
    }
    // Legacy persisted records created before SSOT do not carry `externalAgent`.
    // Fall back once to legacy localStorage if present, otherwise stay on base.
    const legacy = readSelection(sessionSelectionKey(targetSessionId));
    values.value.set(targetSessionId, legacy);
  }

  for (const record of initialSessions ?? []) {
    hydrateSessionExternalAgent(record.sessionId, record.externalAgent);
  }

  const externalAgent = computed(() =>
    values.value.has(sessionId.value)
      ? values.value.get(sessionId.value)
      : readSelection(sessionSelectionKey(sessionId.value))
  );

  function setSessionSelection(selection: ExternalAgentSelection | undefined) {
    const session = sessionId.value;
    const normalized = normalizeSelection(selection);
    values.value.set(session, normalized);
    writeSelection(sessionSelectionKey(session), normalized);
  }

  function selectExternalAgent(selection: ExternalAgentSelection | undefined) {
    const normalized = normalizeSelection(selection);
    setSessionSelection(normalized);
    if (workKey) {
      hasExplicitWorkSelection = true;
      workSelection = normalized;
      writeWorkSelection(workKey, normalized);
    }
  }

  function inheritExternalAgentForNewSession() {
    const selection = workKey
      ? hasExplicitWorkSelection
        ? workSelection
        : readSelection(workKey)
      : undefined;
    if (selection) setSessionSelection(selection);
    else values.value.set(sessionId.value, undefined);
  }

  /** A work without conversations starts on its saved choice, else the default. */
  function startWorkOnDefaultExternalAgent(
    fallback: ExternalAgentSelection | null
  ) {
    if (!workKey || values.value.has(sessionId.value)) return;
    if (hasExplicitWorkSelection || hasWorkSelection(workKey))
      inheritExternalAgentForNewSession();
    else if (fallback) selectExternalAgent(fallback);
  }

  return {
    externalAgent,
    selectExternalAgent,
    hydrateSessionExternalAgent,
    inheritExternalAgentForNewSession,
    startWorkOnDefaultExternalAgent
  };
}

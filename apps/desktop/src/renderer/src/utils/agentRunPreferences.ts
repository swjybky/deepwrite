import { shortBookConversationKey } from "./bookConversationKey";
import {
  type AgentTeamRunMode,
  type ExternalAgentSelection,
  type ThinkingLevel
} from "@deepwrite/contracts";
import type { AgentApprovalMode } from "../types/conversation";
import type { WorkspaceDocument } from "../types/workspace";
import { isRecord } from "@deepwrite/shared";

export const AGENT_RUN_PREFERENCES_STORAGE_KEY =
  "deepwrite:agent-run-preferences:v2";
export const AGENT_MODEL_SELECTION_STORAGE_KEY =
  "deepwrite:agent-model-selection:v1";

export interface AgentModelSelection {
  selectedModelId: string;
  thinkingLevel: ThinkingLevel;
  /** A host override belongs to the conversation that explicitly selected it. */
  siteAgentSessionId?: string;
  webSearchEnabled?: boolean;
}

export interface AgentRunPreferences {
  temperature: number;
  approvalMode: AgentApprovalMode;
  agentTeamMode?: AgentTeamRunMode;
}

export type AgentRunPreferencesByScope = Record<string, AgentRunPreferences>;

export function activeAgentDocumentForSelection(
  selectedDocument: WorkspaceDocument,
  activeCreationDocument: WorkspaceDocument
): WorkspaceDocument {
  return selectedDocument.domain === "creation"
    ? activeCreationDocument
    : selectedDocument;
}

export function agentRunScopeForDocument(document: WorkspaceDocument): string {
  if (
    document.libraryId &&
    (document.domain === "skill" || document.domain === "material")
  ) {
    return `library:${document.domain}`;
  }
  return document.workspaceId ? `book:${document.workspaceId}` : "general";
}

export function resolveAgentRunPreferencesForScope(
  preferencesByScope: AgentRunPreferencesByScope,
  scope: string
): AgentRunPreferences | undefined {
  return (
    preferencesByScope[scope] ??
    (scope.startsWith("mystery:") ? preferencesByScope.mystery : undefined)
  );
}

/** External agents run in all creation workspaces (short, script, wemedia, academic, mystery, and long). */
export function defaultExternalAgentForScope(
  selection: ExternalAgentSelection | null,
  scope: string,
  documents: readonly WorkspaceDocument[]
): ExternalAgentSelection | null {
  if (!selection || scope.startsWith("long:") || scope.startsWith("mystery:"))
    return selection;
  const type = documents.find(
    (document) =>
      document.workspaceId && `book:${document.workspaceId}` === scope
  )?.workspaceType;
  return type === "short" ||
    type === "script" ||
    type === "wemedia" ||
    type === "academic"
    ? selection
    : null;
}

export function agentConversationKeyForDocument(
  document: WorkspaceDocument
): string {
  if (
    document.libraryId &&
    (document.domain === "skill" || document.domain === "material")
  ) {
    return `library:${document.domain}`;
  }
  return document.workspaceId
    ? shortBookConversationKey(document.workspaceId)
    : "general";
}

function validThinkingLevel(value: unknown): value is ThinkingLevel {
  return (
    value === "off" ||
    (typeof value === "string" &&
      value.length >= 1 &&
      value.length <= 64 &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(value))
  );
}

export function parseAgentModelSelection(
  storedValue: string | null
): AgentModelSelection | undefined {
  if (!storedValue) return undefined;
  try {
    const value: unknown = JSON.parse(storedValue);
    if (
      !isRecord(value) ||
      typeof value.selectedModelId !== "string" ||
      value.selectedModelId.length > 120 ||
      !validThinkingLevel(value.thinkingLevel)
    ) {
      return undefined;
    }
    return {
      selectedModelId: value.selectedModelId,
      thinkingLevel: value.thinkingLevel,
      ...(typeof value.siteAgentSessionId === "string" &&
      value.siteAgentSessionId
        ? { siteAgentSessionId: value.siteAgentSessionId }
        : {}),
      ...(typeof value.webSearchEnabled === "boolean"
        ? { webSearchEnabled: value.webSearchEnabled }
        : {})
    };
  } catch {
    return undefined;
  }
}

function parseAgentRunPreference(
  value: unknown
): AgentRunPreferences | undefined {
  if (
    !isRecord(value) ||
    typeof value.temperature !== "number" ||
    !Number.isFinite(value.temperature) ||
    value.temperature < 0 ||
    value.temperature > 2 ||
    (value.approvalMode !== "request-approval" &&
      value.approvalMode !== "auto-approve") ||
    (value.agentTeamMode !== undefined &&
      value.agentTeamMode !== "normal" &&
      value.agentTeamMode !== "team")
  ) {
    return undefined;
  }

  return {
    temperature: value.temperature,
    approvalMode: value.approvalMode,
    agentTeamMode: value.agentTeamMode === "normal" ? "normal" : "team"
  };
}

export function normalizeAgentRunPreferences(
  value: unknown
): AgentRunPreferencesByScope {
  if (!isRecord(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([scope, preference]) => {
      const maximumScopeLength = scope.startsWith("library:") ? 540 : 517;
      if (!scope.trim() || scope.length > maximumScopeLength) return [];
      const parsed = parseAgentRunPreference(preference);
      return parsed ? [[scope, parsed]] : [];
    })
  );
}

export function parseAgentRunPreferences(
  storedValue: string | null
): AgentRunPreferencesByScope {
  if (!storedValue) return {};

  try {
    return normalizeAgentRunPreferences(JSON.parse(storedValue) as unknown);
  } catch {
    return {};
  }
}

import {
  AGENT_TEAM_USAGE_INSTRUCTIONS_MAX_LENGTH,
  type ShortAgentSubagentDefinition
} from "@deepwrite/contracts/renderer";
import { createId } from "@deepwrite/shared";
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type Ref
} from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator } from "../i18n";
import { formatError } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";

const t = createScopedTranslator("components.agentTeamOptions");

export interface TeamUsageOptions {
  team: {
    parentAgentId: string;
    subagents: readonly ShortAgentSubagentDefinition[];
  };
  modelId: string | null;
  dwPresetEnabled?: boolean;
  disabled: boolean;
  readOnly: boolean;
}

export function useTeamUsageGeneration(
  props: TeamUsageOptions,
  instructions: Ref<string>,
  parallel: Ref<boolean>
) {
  const preview = ref("");
  const cancel = shallowRef<(() => void) | null>(null);
  // Send only public role descriptions, never member prompts, model settings or preset bodies.
  const members = computed(() =>
    props.team.subagents
      .filter(
        (member) =>
          member.enabled && (!member.dwPreset || props.dwPresetEnabled)
      )
      .map(({ name, description, agentMode }) => ({
        name: name.trim(),
        description: description.trim(),
        agentMode
      }))
  );
  const source = computed(() =>
    JSON.stringify({
      workspace: props.team.parentAgentId,
      parallelSubagents: parallel.value,
      members: members.value,
      currentInstructions: instructions.value.trim()
    })
  );

  function reset() {
    cancel.value?.();
    preview.value = "";
  }
  // Never apply a late answer to a different draft, including after discard or navigation.
  watch([source, () => props.disabled, () => props.readOnly], reset);
  onScopeDispose(reset);

  async function generate(): Promise<void> {
    if (props.disabled || props.readOnly || cancel.value) return;
    if (!members.value.length) {
      uiMessage.warning(t("noMembers"));
      return;
    }
    if (members.value.some(({ name, description }) => !name || !description)) {
      uiMessage.warning(t("incompleteMember"));
      return;
    }
    const api = deepwriteApi();
    if (!api || !props.modelId) {
      uiMessage.warning(t("noModel"));
      return;
    }

    const sessionId = createId("team_usage");
    let runId: string | undefined;
    let cancelled = false;
    const unsubscribe = api.events.subscribe((event) => {
      if (
        event.type !== "agent.message_completed" &&
        event.type !== "agent.error"
      )
        return;
      if (
        event.payload.sessionId !== sessionId ||
        (runId && event.payload.runId !== runId)
      )
        return;
      finish();
      if (event.type === "agent.error") {
        uiMessage.error(event.payload.message || t("failed"));
        return;
      }
      if (event.payload.stopReason === "aborted") return;
      const result = event.payload.content.trim();
      if (
        !result ||
        result.length > AGENT_TEAM_USAGE_INSTRUCTIONS_MAX_LENGTH ||
        event.payload.stopReason === "length" ||
        event.payload.stopReason === "error"
      ) {
        uiMessage.error(t("failed"));
        return;
      }
      if (result === instructions.value.trim()) uiMessage.info(t("unchanged"));
      else if (instructions.value.trim()) preview.value = result;
      else instructions.value = result;
    });

    function finish() {
      unsubscribe();
      cancel.value = null;
    }

    const abort = (id: string) => {
      void api.session.abort({ sessionId, runId: id }).catch(() => undefined);
    };

    cancel.value = () => {
      cancelled = true;
      finish();
      if (runId) abort(runId);
    };
    try {
      const accepted = await api.session.prompt({
        sessionId,
        modelId: props.modelId,
        message: source.value,
        workspaceContext: { teamUsageAuthoring: true }
      });
      runId = accepted.runId;
      if (cancelled) abort(runId);
    } catch (error) {
      if (cancelled) return;
      finish();
      uiMessage.error(formatError(error, t("failed")));
    }
  }

  function applyPreview() {
    if (!preview.value || props.disabled || props.readOnly) return;
    instructions.value = preview.value;
    preview.value = "";
  }
  return { generate, cancel, preview, applyPreview };
}

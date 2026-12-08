<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import { formatModelProviderError } from "../i18n/errors";
import { computed } from "vue";
import {
  subagentRunDetailId,
  type AgentSubagentRun
} from "../types/conversation";
import {
  subagentProcessingDisplayItems,
  subagentDwPresetOutput,
  subagentRetryStatus,
  subagentRuntimeAttribution,
  type SubagentProcessingDisplayItem
} from "./subagentRunPresentation";
import ConversationRunClock from "./ConversationRunClock.vue";
import ConversationWorkGroup from "./ConversationWorkGroup.vue";
import StreamedContent from "./StreamedContent.vue";

const t = createScopedTranslator("components.subagentRunList");

const props = defineProps<{ run: AgentSubagentRun }>();

const errorMessage = computed(() => {
  const message =
    props.run.errorMessage ||
    (props.run.status === "error" ? props.run.summary : undefined);
  return message ? formatModelProviderError(message) : undefined;
});

const presetOutput = computed(() => subagentDwPresetOutput(props.run));
const runtimeAttribution = computed(() =>
  subagentRuntimeAttribution(props.run)
);

// Built once per change, reusing unchanged groups so a streaming child only
// re-renders the part that grew.
const items = computed<SubagentProcessingDisplayItem[]>((previous) =>
  subagentProcessingDisplayItems(props.run, previous)
);
</script>

<template>
  <div class="subagent-run-detail">
    <section class="subagent-run-handoff subagent-run-assigned-task">
      <strong>{{ t("taskAssignedByPrimaryAgent") }}</strong>
      <p>{{ run.task }}</p>
    </section>
    <section
      v-if="runtimeAttribution"
      class="subagent-run-handoff subagent-run-runtime"
    >
      <strong>{{ t("executionModel") }}</strong>
      <p>{{ runtimeAttribution }}</p>
    </section>
    <section
      v-if="run.draw?.role === 'candidate' && run.draw.variant"
      class="subagent-run-handoff subagent-run-assigned-task"
    >
      <strong>{{ t("drawVariant") }}</strong>
      <p>{{ run.draw.variant }}</p>
    </section>
    <section v-if="run.dwPreset?.world" class="subagent-run-handoff">
      <details class="subagent-dw-world">
        <summary>{{ dwPresetMemberT("dwPresetWorld") }}</summary>
        <pre>{{ run.dwPreset.world }}</pre>
      </details>
    </section>
    <ConversationRunClock v-slot="{ now }" :active="run.status === 'running'">
      <div v-if="subagentRetryStatus(run, now)" class="subagent-run-waiting">
        {{ subagentRetryStatus(run, now) }}
      </div>
    </ConversationRunClock>
    <div
      v-if="items.length"
      class="subagent-processing-list"
      :aria-label="t('subagentExecution')"
    >
      <template v-for="item in items" :key="item.id">
        <ConversationWorkGroup
          v-if="item.type === 'work-group'"
          :item="item"
          :streaming="run.status === 'running'"
          :detail-id-prefix="subagentRunDetailId(run)"
        />
        <div
          v-else-if="item.type === 'response' && !presetOutput"
          class="processing-step processing-response subagent-processing-response"
        >
          <StreamedContent
            :content="item.content"
            format="markdown"
            :streaming="run.status === 'running'"
          />
        </div>
      </template>
    </div>
    <div v-else-if="run.status === 'running'" class="subagent-run-waiting">
      {{ t("startingIndependentContextAndReceivingEvents") }}
    </div>

    <div v-if="presetOutput" class="subagent-dw-columns">
      <section class="subagent-run-handoff">
        <strong>{{ dwPresetMemberT("dwPresetDeduction") }}</strong>
        <p>{{ presetOutput.deduction || dwPresetMemberT("dwPresetEmpty") }}</p>
      </section>
      <section class="subagent-run-handoff">
        <strong>{{ dwPresetMemberT("dwPresetDelivery") }}</strong>
        <p>{{ presetOutput.delivery }}</p>
      </section>
    </div>
    <ul v-if="run.dwPreset?.warnings?.length" class="subagent-dw-warnings">
      <li v-for="warning in run.dwPreset.warnings" :key="warning">
        {{ warning }}
      </li>
    </ul>

    <section v-if="errorMessage" class="subagent-run-handoff is-error">
      <strong>{{ t("completionNotes") }}</strong>
      <p>{{ errorMessage }}</p>
    </section>
  </div>
</template>

<style scoped>
.subagent-dw-world > summary {
  cursor: pointer;
  color: var(--text-primary, #202226);
  font-size: 0.785714rem;
  font-weight: 650;
}

.subagent-dw-world > pre {
  max-height: 260px;
  margin: 8px 0 0;
  overflow: auto;
  font: inherit;
  white-space: pre-wrap;
}

.subagent-dw-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 10px;
  min-width: 0;
}

.subagent-dw-columns p {
  white-space: pre-wrap;
}

.subagent-dw-warnings {
  margin: 0;
  padding-left: 18px;
  color: var(--text-tertiary, #8b8f94);
  font-size: 0.785714rem;
}
</style>

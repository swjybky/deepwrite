<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { systemEventCenter } from "../../events/systemEventCenter";
import { uiMessage } from "../../ui-feedback";
import {
  formatRelayDate,
  relaySettings,
  relayState as state,
  relayText as t
} from "./relay-settings";

const unsubscribe = systemEventCenter.subscribe(
  "externalRelay.changed",
  (event) => {
    state.value = event.payload;
  }
);
onUnmounted(unsubscribe);
onMounted(() => {
  // Read pending approvals if the workspace window reloaded during an approval.
  void relaySettings({ action: "overview" }).catch(() => {});
});
const current = computed(() => state.value?.approvals[0]);
const dialog = ref<HTMLDialogElement | null>(null);
const deny = ref<HTMLButtonElement | null>(null);
const busy = ref(false);
watch(
  [dialog, () => current.value?.nonce],
  ([element, nonce]) => {
    if (nonce && element) {
      if (!element.open) element.showModal();
      deny.value?.focus();
    }
  },
  { flush: "post" }
);

async function decide(allow: boolean) {
  const approval = current.value;
  if (!approval || busy.value) return;
  busy.value = true;
  try {
    await relaySettings({ action: "decide", nonce: approval.nonce, allow });
  } catch {
    uiMessage.error(t("failed"));
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Teleport to="body">
    <dialog
      v-if="state && current"
      ref="dialog"
      class="relay-approval"
      aria-labelledby="relay-approval-title"
      aria-describedby="relay-approval-description"
      @cancel.prevent="decide(false)"
    >
      <h2 id="relay-approval-title">
        {{ t(current.kind === "grant" ? "grantTitle" : "operationTitle") }}
      </h2>
      <p id="relay-approval-description">
        {{
          t(
            current.kind === "grant"
              ? "grantDescription"
              : "operationDescription"
          )
        }}
      </p>
      <p v-if="current.force && current.tool === 'restart_app'">
        <strong>{{ t("forceNotice") }}</strong>
      </p>
      <p v-if="current.tool === 'open_in_app'">{{ t("openNotice") }}</p>
      <p v-if="current.permanentDelete">
        <strong>{{ t("permanentNotice") }}</strong>
      </p>
      <p v-if="current.sharedStructure">{{ t("sharedNotice") }}</p>
      <p v-if="current.tool === 'restore_long_structure'">
        {{ t("restoreNotice") }}
      </p>
      <p v-if="current.tool === 'run_agent'">{{ t("paidNotice") }}</p>
      <dl>
        <dt>{{ t("subject") }}</dt>
        <dd>{{ current.subjectId }}</dd>
        <dt>{{ t("grant") }}</dt>
        <dd>{{ current.grantId }}</dd>
        <dt>{{ t("relay") }}</dt>
        <dd>{{ state.serviceUrl }}</dd>
        <dt>{{ t("deviceId") }}</dt>
        <dd>{{ state.deviceId }}</dd>
        <template v-if="current.tool"
          ><dt>{{ t("tool") }}</dt>
          <dd>{{ current.tool }}</dd></template
        >
        <template v-if="current.target"
          ><dt>{{ t("target") }}</dt>
          <dd class="relay-impact">{{ current.target }}</dd></template
        >
        <template v-if="current.grantExpiresAt"
          ><dt>{{ t("grantExpiry") }}</dt>
          <dd>{{ formatRelayDate(current.grantExpiresAt) }}</dd></template
        >
        <dt>{{ t("deadline") }}</dt>
        <dd>{{ formatRelayDate(current.expiresAt) }}</dd>
      </dl>
      <footer>
        <button
          ref="deny"
          type="button"
          :disabled="busy"
          @click="decide(false)"
        >
          {{ t("reject") }}</button
        ><button type="button" :disabled="busy" @click="decide(true)">
          {{ t(current.kind === "grant" ? "allowGrant" : "allowOnce") }}
        </button>
      </footer>
    </dialog>
  </Teleport>
</template>
<style scoped>
.relay-approval {
  box-sizing: border-box;
  max-width: min(510px, 92vw);
  max-height: 90vh;
  overflow: auto;
  padding: 22px;
  border: 1px solid var(--theme-line);
  border-radius: 14px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font-family: var(--ui-font);
}
.relay-approval::backdrop {
  background: color-mix(in srgb, var(--text-primary) 28%, transparent);
}
h2 {
  margin: 0;
  font-size: 1.2rem;
}
p {
  line-height: 1.55;
}
dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 12px;
  border-block: 1px solid var(--theme-line-soft);
  padding-block: 12px;
  font-size: 0.92rem;
}
dt {
  color: var(--text-secondary);
}
dd {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
  unicode-bidi: plaintext;
}
.relay-impact {
  font-weight: 600;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
button {
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-main);
  color: var(--text-primary);
  padding: 7px 12px;
  font: inherit;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>

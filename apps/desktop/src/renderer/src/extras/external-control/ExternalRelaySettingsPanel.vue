<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { ExternalRelaySettingsIntent } from "@deepwrite/contracts/renderer";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import {
  formatRelayDate,
  relaySettings,
  relayState as state,
  relayText as t
} from "./relay-settings";

const serviceUrl = ref("");
const deviceId = ref("");
const credential = ref("");
const busy = ref(false);
const clock = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
const mcpUrl = computed(() =>
  state.value?.paired
    ? `${state.value.serviceUrl}/v1/devices/${state.value.deviceId}/mcp`
    : ""
);
const config = computed(
  () =>
    `codex mcp add deepwrite --url ${mcpUrl.value} --bearer-token-env-var DEEPWRITE_MCP_TOKEN`
);
const retrySeconds = computed(() =>
  Math.max(
    0,
    Math.ceil((Date.parse(state.value?.retryAt ?? "") - clock.value) / 1000)
  )
);
const keyExpiresSoon = computed(() => {
  const ms = Date.parse(state.value?.keyExpiresAt ?? "") - clock.value;
  return ms > 0 && ms < 7 * 86400_000;
});
const showForm = computed(
  () =>
    state.value?.enabled &&
    (!state.value.paired || state.value.status === "unauthorized")
);

watch(
  () => [state.value?.serviceUrl, state.value?.deviceId] as const,
  ([url, id]) => {
    serviceUrl.value = url || "";
    deviceId.value = id || "";
  },
  { immediate: true }
);
watch(showForm, (visible) => {
  if (!visible) credential.value = "";
});
onMounted(() => {
  timer = setInterval(() => {
    clock.value = Date.now();
  }, 1000);
  if (!state.value) void act({ action: "overview" });
});
onUnmounted(() => clearInterval(timer));

async function act(intent: ExternalRelaySettingsIntent) {
  if (busy.value) return;
  busy.value = true;
  try {
    await relaySettings(intent);
  } catch {
    uiMessage.error(t(intent.action === "pair" ? "pairFailed" : "failed"));
  } finally {
    busy.value = false;
  }
}

function toggle(event: Event) {
  const input = event.target as HTMLInputElement;
  const enabled = input.checked;
  input.checked = !!state.value?.enabled;
  void act({ action: "enable", enabled });
}

async function pair() {
  let origin: string;
  try {
    const url = new URL(serviceUrl.value.trim());
    if (
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error();
    origin = url.origin;
  } catch {
    uiMessage.error(t("invalidAddress"));
    return;
  }
  const id = deviceId.value.trim();
  if (
    !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(id)
  ) {
    uiMessage.error(t("invalidDevice"));
    return;
  }
  if (
    !(await uiConfirm({
      message: t("trust", { origin }),
      confirmLabel: t("trustConfirm")
    }))
  )
    return;
  const secret = credential.value.trim();
  credential.value = "";
  await act({
    action: "pair",
    serviceUrl: origin,
    deviceId: id,
    credential: secret
  });
}

async function forget() {
  if (
    await uiConfirm({
      message: t("forgetMessage"),
      confirmLabel: t("forget"),
      danger: true
    })
  )
    await act({ action: "forget" });
}

async function transfer(runId: string, originalGrantId: string, event: Event) {
  const select = event.target as HTMLSelectElement;
  const grantId = select.value;
  select.value = "";
  const recipient = state.value?.clients.find(
    (client) => client.grantId === grantId
  );
  if (!recipient || grantId === originalGrantId) return;
  const agreed = await uiConfirm({
    message: t("transferMessage", {
      run: runId,
      owner: originalGrantId,
      recipient: recipient.subjectId + " · " + grantId
    }),
    confirmLabel: t("transfer")
  });
  if (
    agreed &&
    state.value?.runs?.some(
      (run) => run.runId === runId && run.grantId === originalGrantId
    )
  )
    await act({ action: "transferRun", runId, grantId });
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}
</script>
<template>
  <section class="relay-panel" :aria-label="t('title')">
    <h2 class="settings-group-title">{{ t("title") }}</h2>
    <template v-if="state">
      <div class="settings-card">
        <label class="settings-item"
          ><span class="settings-item-text"
            ><strong>{{ t("enabledLabel") }}</strong
            ><small>{{ t("capabilities") }}</small></span
          >
          <span class="settings-toggle"
            ><input
              type="checkbox"
              :aria-label="t('enabledLabel')"
              :checked="state.enabled"
              :disabled="busy"
              @change="toggle"
          /></span>
        </label>
        <div
          v-if="state.enabled || state.paired"
          class="settings-item external-control-row"
        >
          <strong>{{ t("status") }}</strong>
          <span
            role="status"
            class="relay-status"
            :class="{ 'is-online': state.status === 'online' }"
            >{{ t(state.status) }}
            <small v-if="state.status === 'backoff' && state.retryAt">{{
              t("retryIn", { seconds: retrySeconds })
            }}</small></span
          >
        </div>
        <form
          v-if="showForm"
          class="settings-item relay-form"
          @submit.prevent="pair"
        >
          <label
            >{{ t("serviceUrl")
            }}<input
              v-model="serviceUrl"
              type="url"
              :placeholder="t('urlExample')"
              autocomplete="off"
              required
          /></label>
          <label
            >{{ t("deviceId")
            }}<input
              v-model="deviceId"
              type="text"
              autocomplete="off"
              spellcheck="false"
              required
          /></label>
          <label
            >{{ t("credential")
            }}<input
              v-model="credential"
              type="password"
              autocomplete="off"
              required
          /></label>
          <button
            class="external-control-button"
            type="submit"
            :disabled="busy || !serviceUrl || !deviceId || !credential"
          >
            {{ t("pair") }}
          </button>
        </form>
        <template v-if="state.paired">
          <div class="settings-item relay-details">
            <dl>
              <dt>{{ t("relay") }}</dt>
              <dd>{{ state.serviceUrl }}</dd>
              <dt>{{ t("device") }}</dt>
              <dd>
                {{ state.deviceName ? state.deviceName + " · " : ""
                }}{{ state.deviceId }}
              </dd>
              <template v-if="state.keySuffix"
                ><dt>{{ t("key") }}</dt>
                <dd>•••• {{ state.keySuffix }}</dd></template
              >
              <template v-if="state.keyExpiresAt"
                ><dt>{{ t("keyExpiry") }}</dt>
                <dd>
                  {{ formatRelayDate(state.keyExpiresAt) }}
                  <strong v-if="keyExpiresSoon">{{ t("expiring") }}</strong>
                </dd></template
              >
              <template v-if="state.heartbeatAt"
                ><dt>{{ t("heartbeat") }}</dt>
                <dd>{{ formatRelayDate(state.heartbeatAt) }}</dd></template
              >
            </dl>
            <div class="relay-actions">
              <button
                v-if="
                  state.enabled &&
                  ['online', 'connecting', 'backoff'].includes(state.status)
                "
                class="external-control-button"
                type="button"
                :disabled="busy"
                @click="act({ action: 'disconnect' })"
              >
                {{ t("disconnect") }}
              </button>
              <button
                v-else-if="state.enabled && !showForm"
                class="external-control-button"
                type="button"
                :disabled="busy || state.status === 'draining'"
                @click="act({ action: 'reconnect' })"
              >
                {{ t("reconnect") }}
              </button>
              <button
                class="external-control-button"
                type="button"
                :disabled="busy"
                @click="forget"
              >
                {{ t("forget") }}
              </button>
            </div>
          </div>
          <div class="settings-item relay-details">
            <strong>{{ t("clientUrl") }}</strong
            ><code>{{ mcpUrl }}</code> <strong>{{ t("clientConfig") }}</strong
            ><small>{{ t("configHint") }}</small>
            <pre class="external-control-code">{{ config }}</pre>
            <div class="relay-actions">
              <button
                class="external-control-button"
                type="button"
                @click="copy(mcpUrl)"
              >
                {{ t("copyUrl") }}
              </button>
              <button
                class="external-control-button"
                type="button"
                @click="copy(config)"
              >
                {{ t("copyConfig") }}
              </button>
            </div>
          </div>
        </template>
      </div>
      <template v-if="state.clients.length">
        <h3>{{ t("allowed") }}</h3>
        <div class="settings-card">
          <div
            v-for="client in state.clients"
            :key="client.grantId"
            class="settings-item external-control-row"
          >
            <span class="settings-item-text"
              ><strong>{{ client.subjectId }}</strong
              ><small>{{ client.grantId }}</small></span
            >
            <button
              class="external-control-button"
              type="button"
              :disabled="busy"
              @click="act({ action: 'revoke', grantId: client.grantId })"
            >
              {{ t("revoke") }}
            </button>
          </div>
        </div>
      </template>
      <template v-if="state.runs?.length">
        <h3>{{ t("running") }}</h3>
        <div class="settings-card">
          <div
            v-for="run in state.runs"
            :key="run.runId"
            class="settings-item external-control-row"
          >
            <span class="settings-item-text"
              ><strong>{{ run.runId }}</strong
              ><small>{{ run.grantId }}</small></span
            ><button
              type="button"
              class="external-control-button"
              :disabled="busy"
              @click="act({ action: 'stopRun', runId: run.runId })"
            >
              {{ t("stop") }}
            </button>
            <label
              v-if="
                state.clients.some((client) => client.grantId !== run.grantId)
              "
              class="relay-transfer"
            >
              {{ t("transfer") }}
              <select
                :disabled="busy"
                @change="transfer(run.runId, run.grantId, $event)"
              >
                <option value="">{{ t("chooseClient") }}</option>
                <option
                  v-for="client in state.clients.filter(
                    (c) => c.grantId !== run.grantId
                  )"
                  :key="client.grantId"
                  :value="client.grantId"
                >
                  {{ client.subjectId }} · {{ client.grantId }}
                </option>
              </select>
            </label>
          </div>
        </div>
      </template>
      <template v-if="state.activity.length">
        <h3>{{ t("activity") }}</h3>
        <div class="settings-card external-control-activity">
          <div
            v-for="item in state.activity"
            :key="item.traceId + item.time + item.phase"
            class="external-control-log"
          >
            <time>{{ formatRelayDate(item.time) }}</time
            ><code>{{ item.tool }}</code
            ><code>{{ item.traceId }}</code
            ><span>{{ t(item.phase) }}</span>
          </div>
        </div>
      </template>
    </template>
    <div v-else class="settings-card settings-item external-control-row">
      <span>{{ t("unavailable") }}</span
      ><button
        type="button"
        class="external-control-button"
        :disabled="busy"
        @click="act({ action: 'overview' })"
      >
        {{ t("retry") }}
      </button>
    </div>
  </section>
</template>
<style scoped src="../../components/settings-page.css"></style>
<style scoped src="./external-control-settings.css"></style>
<style scoped>
.relay-panel {
  display: grid;
  gap: 10px;
  margin-block: 14px;
}
.relay-panel h2,
.relay-panel h3 {
  margin: 0;
}
.relay-panel h3 {
  color: var(--text-secondary);
  font-size: 0.92rem;
}
.relay-status {
  color: var(--text-secondary);
}
.relay-status.is-online {
  color: var(--text-primary);
  font-weight: 600;
}
.relay-status.is-online::before {
  content: "";
  display: inline-block;
  width: 0.5em;
  height: 0.5em;
  margin-inline-end: 0.45em;
  border-radius: 50%;
  background: var(--status-success, #398454);
}
.relay-form,
.relay-details {
  display: grid;
  align-items: start;
  gap: 10px;
  cursor: default;
}
.relay-form label {
  display: grid;
  gap: 5px;
  color: var(--text-secondary);
  font-size: 0.9rem;
}
.relay-form input {
  min-width: 0;
  border: 1px solid var(--theme-line);
  border-radius: 7px;
  background: var(--surface-main);
  color: var(--text-primary);
  padding: 7px 10px;
  font: inherit;
  user-select: text;
}
.relay-form button {
  justify-self: start;
}
.relay-details dl {
  display: grid;
  grid-template-columns: minmax(min-content, auto) 1fr;
  gap: 4px 16px;
  margin: 0;
  align-items: baseline;
}
.relay-details dt,
.relay-details small {
  color: var(--text-secondary);
}
.relay-details dd {
  margin: 0;
}
.relay-details code,
.relay-details dd {
  overflow-wrap: anywhere;
  user-select: text;
}
.relay-details pre {
  margin: 0;
}
.relay-transfer {
  display: grid;
  gap: 4px;
  max-width: 45%;
  color: var(--text-secondary);
  font-size: 0.86rem;
}
.relay-transfer select {
  min-width: 0;
  width: 100%;
  padding: 5px;
  border: 1px solid var(--theme-line);
  border-radius: 6px;
  background: var(--surface-main);
  color: var(--text-primary);
  font: inherit;
}
.relay-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>

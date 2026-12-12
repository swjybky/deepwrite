<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { systemEventCenter } from "../events/systemEventCenter";
import {
  formatRelayDate,
  officialMcp,
  officialMcpErrorText,
  officialMcpToken,
  officialState as state,
  relaySettings,
  relayState as relay,
  relayText as t
} from "../extras/external-control/relay-settings";
import MarketplaceAuthForm from "./MarketplaceAuthForm.vue";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import type { OfficialMcpIntent } from "@deepwrite/contracts/renderer";

const props = defineProps<{ tokenConfigured: boolean }>();

const busy = ref(false);
const loadFailed = ref(false);
const code = ref("");
const token = ref("");
const client = ref<"claude" | "codex">("claude");
const clock = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;

const unsubscribe = systemEventCenter.subscribe(
  "externalRelay.changed",
  (event) => {
    relay.value = event.payload;
  }
);
onMounted(() => {
  timer = setInterval(() => (clock.value = Date.now()), 1000);
  void refresh();
});
onUnmounted(() => {
  unsubscribe();
  clearInterval(timer);
  token.value = "";
});
watch(
  () => props.tokenConfigured,
  () => void refresh()
);

const sub = computed(() => state.value?.subscription ?? null);
const active = computed(() => sub.value?.status === "active");
const here = computed(
  () => active.value && !!sub.value?.thisDevice && !!state.value?.bound
);
const needsReconnect = computed(
  () => here.value && relay.value?.status === "unauthorized"
);
const daysLeft = computed(() =>
  Math.max(
    0,
    Math.ceil(
      (Date.parse(sub.value?.expiresAt ?? "") - clock.value) / 86400_000
    )
  )
);
const retrySeconds = computed(() =>
  Math.max(
    0,
    Math.ceil((Date.parse(relay.value?.retryAt ?? "") - clock.value) / 1000)
  )
);
const connected = computed(() =>
  ["online", "connecting", "backoff"].includes(relay.value?.status ?? "")
);
const shownToken = computed(() => token.value || "dwc_••••••••");
function command(secret: string) {
  const url = state.value?.mcpUrl ?? "";
  return client.value === "claude"
    ? `claude mcp add --transport http deepwrite ${url} --header "Authorization: Bearer ${secret}"`
    : `DEEPWRITE_MCP_TOKEN=${secret} codex mcp add deepwrite --url ${url} --bearer-token-env-var DEEPWRITE_MCP_TOKEN`;
}

async function refresh() {
  try {
    await Promise.all([
      officialMcp({ action: "overview" }),
      relaySettings({ action: "overview" })
    ]);
    loadFailed.value = false;
  } catch {
    loadFailed.value = true;
  }
}

async function act(intent: OfficialMcpIntent, done?: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    await officialMcp(intent);
    if (done) uiMessage.success(t(done as "purchased"));
  } catch (error) {
    uiMessage.error(officialMcpErrorText(error));
  } finally {
    busy.value = false;
  }
}

async function purchase() {
  const current = state.value;
  if (!current) return;
  const agreed = await uiConfirm({
    message: t("purchaseConfirm", {
      price: current.price,
      days: current.periodDays
    }),
    confirmLabel: t("purchaseConfirmLabel")
  });
  if (agreed)
    await act(
      { action: "purchase", idempotencyKey: crypto.randomUUID() },
      "purchased"
    );
}

async function redeem() {
  const value = code.value.trim();
  if (!value) return;
  await act({ action: "redeem", code: value }, "redeemed");
  if (state.value?.subscription?.status === "active") code.value = "";
}

async function useHere() {
  if (
    sub.value?.activated &&
    !sub.value.thisDevice &&
    !(await uiConfirm({
      message: t("useHereConfirm"),
      confirmLabel: t("useHere")
    }))
  )
    return;
  await act({ action: "activate" });
}

async function unbind() {
  if (
    await uiConfirm({
      message: t("unbindConfirm"),
      confirmLabel: t("unbind"),
      danger: true
    })
  )
    await act({ action: "unbind" });
}

// Re-activating mints a new device key and client token and revokes the old
// ones on the relay; the MCP URL stays the same.
async function rotateToken() {
  if (
    !(await uiConfirm({
      message: t("rotateTokenConfirm"),
      confirmLabel: t("rotateToken"),
      danger: true
    }))
  )
    return;
  token.value = "";
  await act({ action: "activate" }, "tokenRotated");
}

async function relayAct(
  intent: Parameters<typeof relaySettings>[0]
): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await relaySettings(intent);
  } catch (error) {
    uiMessage.error(officialMcpErrorText(error));
  } finally {
    busy.value = false;
  }
}

// Copying reads the secret without revealing it; only the show button puts it
// on screen.
async function readToken(): Promise<string> {
  return token.value || (await officialMcpToken());
}

async function toggleToken() {
  if (token.value) {
    token.value = "";
    return;
  }
  try {
    token.value = await officialMcpToken();
  } catch (error) {
    uiMessage.error(officialMcpErrorText(error));
  }
}

async function copy(read: () => string | Promise<string>) {
  try {
    await navigator.clipboard.writeText(await read());
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}
</script>

<template>
  <div class="mcp-stack">
    <section class="mcp-card" aria-labelledby="official-mcp-title">
      <div class="mcp-top">
        <div>
          <span class="mcp-kicker">{{ t("title") }}</span>
          <h3 id="official-mcp-title">
            {{
              sub
                ? t(
                    sub.status === "active"
                      ? "statusActive"
                      : sub.status === "expired"
                        ? "statusExpired"
                        : "statusRevoked"
                  )
                : t("statusNone")
            }}
          </h3>
        </div>
        <span v-if="state?.available && state.price" class="mcp-price">{{
          t("price", { price: state.price, days: state.periodDays })
        }}</span>
      </div>
      <p class="mcp-intro">{{ t("intro") }}</p>

      <div v-if="loadFailed && !state" class="mcp-row">
        <span>{{ t("loadFailed") }}</span>
        <button type="button" class="mcp-secondary" @click="refresh">
          {{ t("retry") }}
        </button>
      </div>

      <template v-else-if="state && !state.signedIn">
        <p class="mcp-note">
          <strong>{{ t("signInTitle") }}</strong
          >{{ t("signInDescription") }}
        </p>
        <MarketplaceAuthForm @authenticated="refresh" />
      </template>

      <template v-else-if="state">
        <div v-if="sub && sub.status === 'active'" class="mcp-metrics">
          <div>
            <span>{{ t("expiresAt") }}</span>
            <strong>{{ formatRelayDate(sub.expiresAt) }}</strong>
          </div>
          <div>
            <span>{{ t("daysLeft", { days: daysLeft }) }}</span>
            <strong>{{
              here
                ? t("thisDevice")
                : sub.activated
                  ? t("otherDevice")
                  : t("notActivated")
            }}</strong>
          </div>
        </div>
        <p v-else-if="sub" class="mcp-note">
          {{ t(sub.status === "expired" ? "expiredHint" : "revokedHint") }}
        </p>

        <p v-if="active && sub?.activated && !sub.thisDevice" class="mcp-note">
          {{ t("otherDeviceHint") }}
        </p>
        <p v-if="needsReconnect" class="mcp-note" role="alert">
          {{ t("reactivateHint") }}
        </p>
        <p v-if="!state.available" class="mcp-note">
          <strong>{{ t("unavailableTitle") }}</strong
          >{{ t("unavailableDescription") }}
        </p>
        <p v-else-if="!tokenConfigured" class="mcp-note">
          <strong>{{ t("needKeyTitle") }}</strong
          >{{ t("needKeyDescription") }}
        </p>

        <div class="mcp-actions">
          <button
            v-if="active && (!here || needsReconnect)"
            type="button"
            class="mcp-primary"
            :disabled="busy"
            @click="useHere"
          >
            {{ needsReconnect ? t("reactivate") : t("useHere") }}
          </button>
          <button
            v-if="state.available && tokenConfigured"
            type="button"
            :class="active ? 'mcp-secondary' : 'mcp-primary'"
            :disabled="busy"
            @click="purchase"
          >
            {{ t(active ? "renew" : "purchase", { days: state.periodDays }) }}
          </button>
        </div>

        <form
          v-if="state.available"
          class="mcp-redeem"
          @submit.prevent="redeem"
        >
          <label for="official-mcp-code">{{ t("redeemLabel") }}</label>
          <input
            id="official-mcp-code"
            v-model="code"
            type="text"
            autocomplete="off"
            spellcheck="false"
            maxlength="64"
            :placeholder="t('redeemPlaceholder')"
          />
          <button
            type="submit"
            class="mcp-secondary"
            :disabled="busy || !code.trim()"
          >
            {{ t("redeem") }}
          </button>
        </form>
      </template>
    </section>

    <section
      v-if="here && state"
      class="mcp-card"
      aria-labelledby="official-mcp-connection"
    >
      <div class="mcp-top">
        <h3 id="official-mcp-connection">{{ t("connection") }}</h3>
        <span
          role="status"
          class="mcp-status"
          :class="{ 'is-online': relay?.status === 'online' }"
          >{{ t(relay?.status ?? "connecting") }}
          <small v-if="relay?.status === 'backoff' && relay.retryAt">{{
            t("retryIn", { seconds: retrySeconds })
          }}</small></span
        >
      </div>
      <dl class="mcp-fields">
        <dt>{{ t("mcpUrl") }}</dt>
        <dd>
          <code>{{ state.mcpUrl }}</code>
          <button
            type="button"
            class="mcp-secondary"
            @click="copy(() => state?.mcpUrl ?? '')"
          >
            {{ t("copy") }}
          </button>
        </dd>
        <dt>{{ t("token") }}</dt>
        <dd>
          <code>{{ shownToken }}</code>
          <button type="button" class="mcp-secondary" @click="toggleToken">
            {{ token ? t("hideToken") : t("showToken") }}
          </button>
          <button type="button" class="mcp-secondary" @click="copy(readToken)">
            {{ t("copy") }}
          </button>
          <button
            type="button"
            class="mcp-secondary is-danger"
            :disabled="busy"
            @click="rotateToken"
          >
            {{ t("rotateToken") }}
          </button>
        </dd>
      </dl>
      <div class="mcp-config">
        <div class="mcp-config-head">
          <strong>{{ t("clientConfig") }}</strong>
          <div class="mcp-segment" role="group" :aria-label="t('clientConfig')">
            <button
              v-for="option in ['claude', 'codex'] as const"
              :key="option"
              type="button"
              :class="{ 'is-active': client === option }"
              :aria-pressed="client === option"
              @click="client = option"
            >
              {{ t(option) }}
            </button>
          </div>
        </div>
        <small>{{ t("configHint") }}</small>
        <pre>{{ command(shownToken) }}</pre>
        <div class="mcp-actions">
          <button
            type="button"
            class="mcp-secondary"
            @click="copy(async () => command(await readToken()))"
          >
            {{ t("copy") }}
          </button>
        </div>
      </div>
      <p class="mcp-risk">{{ t("risk") }}</p>
      <div class="mcp-actions">
        <button
          v-if="connected"
          type="button"
          class="mcp-secondary"
          :disabled="busy"
          @click="relayAct({ action: 'disconnect' })"
        >
          {{ t("disconnect") }}
        </button>
        <button
          v-else-if="!needsReconnect"
          type="button"
          class="mcp-secondary"
          :disabled="busy || relay?.status === 'draining'"
          @click="relayAct({ action: 'reconnect' })"
        >
          {{ t("reconnect") }}
        </button>
        <button
          type="button"
          class="mcp-secondary is-danger"
          :disabled="busy"
          @click="unbind"
        >
          {{ t("unbind") }}
        </button>
      </div>
    </section>

    <section v-if="here && relay?.runs?.length" class="mcp-card">
      <h3>{{ t("running") }}</h3>
      <div v-for="run in relay.runs" :key="run.runId" class="mcp-row">
        <code>{{ run.runId }}</code>
        <button
          type="button"
          class="mcp-secondary"
          :disabled="busy"
          @click="relayAct({ action: 'stopRun', runId: run.runId })"
        >
          {{ t("stop") }}
        </button>
      </div>
    </section>

    <section v-if="here && relay?.activity.length" class="mcp-card">
      <h3>{{ t("activity") }}</h3>
      <div
        v-for="item in relay.activity"
        :key="item.traceId + item.time + item.phase"
        class="mcp-log"
      >
        <time>{{ formatRelayDate(item.time) }}</time>
        <code>{{ item.tool }}</code>
        <span>{{ t(item.phase) }}</span>
      </div>
    </section>
  </div>
</template>

<style scoped src="./site-official-mcp-tab.css"></style>

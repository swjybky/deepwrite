<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  ExternalAgentSelection,
  LocalAgentProvider
} from "@deepwrite/contracts/renderer";
import {
  localAgentT as t,
  piSettingsT as piT,
  localNames,
  useLocalAgentSetup
} from "../composables/useLocalAgentSetup";
import { antigravityTime } from "../composables/antigravityLabels";
import { antigravitySettingsT as shared } from "./antigravitySettingsLabels";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AgentQuotaGroup from "./AgentQuotaGroup.vue";
import ExternalAgentDefaultList from "./ExternalAgentDefaultList.vue";
import { useSettingsStore } from "../stores/settingsStore";
import { useConversationStore } from "../stores/conversationStore";
import { uiConfirm } from "../ui-confirm";

const props = defineProps<{ provider: LocalAgentProvider }>();
const emit = defineEmits<{
  updateDefaultAgent: [selection: ExternalAgentSelection | null];
}>();
const settings = useSettingsStore();
const { state, operation, pending, change, manageAccount } = useLocalAgentSetup(
  props.provider
);
const name = localNames[props.provider];
const codex = props.provider === "codex";
const pi = props.provider === "pi";
// A team run may have repaired the plugin, or the user may have changed
// their Pi credentials outside DeepWrite since the picker was initialized.
if (pi && state.value?.enabled && !pending.value) void change("state");
const conversations = useConversationStore();
const piRunning = computed(
  () =>
    pi &&
    conversations
      .listControllers()
      .some(
        (controller) =>
          controller.isBusy.value &&
          controller.externalAgent.value?.provider === "pi"
      )
);
const busy = computed(() => pending.value || piRunning.value);
const plugin = computed(() => state.value?.pi?.subagents);
const canReuse = computed(() => {
  const mode = state.value?.pi?.codexAuthReuse;
  return mode === "available" || mode === "synced";
});
const signingIn = computed(
  () =>
    operation.value === "login-chatgpt" || operation.value === "cancel-login"
);
const loginDisabled = computed(
  () => busy.value || !state.value?.version || state.value.state === "changed"
);
async function piLogin(action: "reuse-codex-auth" | "login-chatgpt") {
  if (loginDisabled.value) return;
  const auth = state.value?.pi;
  if (
    auth?.hasOpenAI &&
    (action === "login-chatgpt" || auth.codexAuthReuse !== "synced") &&
    !(await uiConfirm({
      message: piT("replace"),
      confirmLabel: piT("replaceAction"),
      danger: true
    }))
  )
    return;
  if (!loginDisabled.value) await change(action);
}
const help = ref(false);
const accounts = computed(() => state.value?.accounts);
const activeAccountId = computed(() => accounts.value?.activeId ?? "system");
const otherAccounts = computed(
  () =>
    accounts.value?.profiles.filter(
      (profile) => profile.id !== activeAccountId.value
    ) ?? []
);
async function setEnabled(enabled: boolean) {
  await change(enabled ? "enable" : "disable");
  if (
    state.value?.enabled === false &&
    settings.generalSettings.defaultExternalAgent?.provider === props.provider
  )
    emit("updateDefaultAgent", null);
}
const guide = codex
  ? "https://developers.openai.com/codex/cli/"
  : pi
    ? "https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/quickstart.md#1-install-pi"
    : "https://code.claude.com/docs/en/setup";
const accountStatus = computed(() => {
  const result = state.value;
  if (pi && result) {
    if (signingIn.value) return piT("authorizing");
    if (result.state === "ready") return "";
    if (result.state === "signed_out" && !canReuse.value)
      return t("signed_out") + " · " + piT("requiresCodex");
    return t(result.state);
  }
  if (!result || pending.value) return shared("detecting");
  if (!codex && result.state === "signed_out") return t("claudeSignedOut");
  if (result.state === "restricted" && result.auth === "claude")
    return t("claudeUnverified");
  if (result.state === "ready" && result.checkedAt) {
    const time = antigravityTime(result.checkedAt);
    return result.auth === "claude"
      ? t("claudeVerified", { time })
      : shared("verifiedAt", { time });
  }
  return t(result.state);
});
const showChooser = computed(
  () =>
    state.value?.state === "missing" || state.value?.state === "incompatible"
);
const accountLabel = computed(() => {
  const result = state.value;
  if (result?.account) return result.account;
  return result?.pi?.providerCount
    ? piT("providers", { count: result.pi.providerCount })
    : "";
});
const quotaGroup = computed(() => {
  const limits = state.value?.limits;
  if (!limits?.length) return;
  return {
    name,
    buckets: limits.map((limit) => ({
      id: limit.name + ":" + (limit.scope ?? ""),
      name: limit.scope ? t("weeklyScoped", { name: limit.scope }) : limit.name,
      window: limit.scope
        ? undefined
        : limit.name === "7d"
          ? "weekly"
          : limit.name,
      remainingFraction: limit.remaining / 100,
      resetAt: limit.resetsAt
    }))
  };
});
// A verified subscription omits limits when the user's traffic setting blocks
// the query. An attempted query that returned no readings yields an empty list.
const quotaDisabled = computed(
  () =>
    state.value?.state === "ready" &&
    state.value.auth === "claude" &&
    state.value.limits === undefined
);
const quotaStatus = computed(() => {
  const result = state.value;
  if (quotaDisabled.value) return t("claudeQuotaDisabled");
  if (pending.value) return shared("quotaRefreshing");
  if (result?.staleLimitsAt)
    return shared("quotaKept", {
      time: antigravityTime(result.staleLimitsAt),
      reason: t("claudeQuotaMissing")
    });
  if (quotaGroup.value && result?.checkedAt)
    return shared("quotaUpdatedAt", {
      time: antigravityTime(result.checkedAt)
    });
  if (result?.state === "ready" && result.auth === "claude")
    return t("claudeQuotaHelp");
  return shared("quotaEmpty");
});
</script>

<template>
  <div class="antigravity-settings">
    <h1 class="settings-title antigravity-title">
      {{ name }} <span>{{ shared("experimental") }}</span>
    </h1>
    <p v-if="!pi" class="antigravity-intro">{{ t("intro", { name }) }}</p>
    <section class="settings-group">
      <h2 class="settings-group-title">{{ shared("enable") }}</h2>
      <div class="settings-card">
        <label class="settings-item">
          <span class="settings-item-text"
            ><strong>{{ t("enable", { name }) }}</strong
            ><small v-if="!pi">{{
              pending ? shared("detecting") : t("hint", { name })
            }}</small>
            <small v-else-if="piRunning">{{ piT("busy") }}</small>
            <small
              v-else-if="operation === 'enable' || operation === 'state'"
              aria-live="polite"
              >{{ piT("preparing") }}</small
            >
          </span>
          <AgentTeamSwitch
            :model-value="Boolean(state?.enabled)"
            :disabled="!state || busy"
            :label="t('enable', { name })"
            @update:model-value="setEnabled"
          />
        </label>
      </div>
    </section>
    <template v-if="state?.enabled">
      <section class="settings-group">
        <h2 class="settings-group-title">{{ shared("networkSection") }}</h2>
        <div class="settings-card">
          <label class="settings-item">
            <span class="settings-item-text"
              ><strong>{{ shared("systemProxy") }}</strong
              ><small v-if="!pi">{{ t("proxy") }}</small></span
            >
            <AgentTeamSwitch
              :model-value="state.useSystemProxy"
              :label="shared('systemProxy')"
              :disabled="busy"
              @update:model-value="change($event ? 'proxy-on' : 'proxy-off')"
            />
          </label>
        </div>
      </section>
      <section class="settings-group">
        <h2 class="settings-group-title">{{ shared("runtime") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>{{ name }} CLI</strong>
              <small
                class="antigravity-status"
                :data-tone="state.version ? 'success' : 'warning'"
              >
                <template v-if="state.version"
                  >{{ shared("installed") }} <code>{{ state.version }}</code
                  ><template v-if="!pi">
                    · {{ shared("local") }}</template
                  ></template
                >
                <template v-else>{{ accountStatus }}</template>
              </small>
            </div>
            <div class="antigravity-actions">
              <a
                v-if="showChooser"
                class="dialog-secondary-button"
                :href="guide"
                target="_blank"
                rel="noopener noreferrer"
                >{{ t("guide") }}</a
              >
              <button
                v-if="showChooser"
                class="dialog-secondary-button"
                type="button"
                :disabled="busy"
                @click="change('select')"
              >
                {{ t("choose") }}
              </button>
              <button
                v-if="state.pinned"
                class="dialog-secondary-button"
                type="button"
                :disabled="busy"
                @click="change('auto')"
              >
                {{ t("automatic") }}
              </button>
              <button
                v-if="state.version || (pi && state.state === 'incompatible')"
                class="dialog-secondary-button"
                type="button"
                :disabled="busy"
                @click="change('update')"
              >
                {{
                  operation === "update"
                    ? t("updating", { name })
                    : t("update", { name })
                }}
              </button>
              <button
                class="dialog-secondary-button"
                type="button"
                :disabled="busy"
                @click="change('detect')"
              >
                {{
                  operation === "detect"
                    ? shared("detecting")
                    : state.state === "changed"
                      ? t("confirm")
                      : shared("detect")
                }}
              </button>
            </div>
          </div>
          <div v-if="pi" class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>pi-subagents</strong>
              <small
                class="antigravity-status"
                :data-tone="plugin?.state === 'ready' ? 'success' : 'warning'"
              >
                <template v-if="operation === 'install-subagents'">{{
                  shared("installing")
                }}</template>
                <template v-else-if="operation === 'update'">{{
                  t("updating", { name: "pi-subagents" })
                }}</template>
                <template v-else-if="plugin?.state === 'ready'"
                  >{{ shared("installed") }}
                  <code>{{ plugin.version }}</code></template
                >
                <template v-else>{{
                  plugin ? piT(plugin.state) : shared("unknown")
                }}</template>
              </small>
            </div>
            <button
              v-if="plugin?.state !== 'ready' && state.version"
              type="button"
              class="dialog-secondary-button"
              :disabled="busy"
              @click="change('install-subagents')"
            >
              {{ shared("retryInstall") }}
            </button>
          </div>
        </div>
      </section>
      <section class="settings-group">
        <h2 class="settings-group-title">
          {{
            pi
              ? piT("auth")
              : t("account", { name: codex ? "ChatGPT" : "Claude" })
          }}
        </h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong class="account-heading"
                >{{ pi ? piT("current") : t("current") }}
                <span v-if="accountLabel" class="antigravity-account-email">
                  · {{ accountLabel }}</span
                ><span v-if="state.state === 'ready'" class="account-badge">{{
                  t("ready")
                }}</span></strong
              >
              <small
                v-if="!pi && state.state === 'ready' && state.checkedAt"
                class="antigravity-status"
                data-tone="success"
                >{{ accountStatus }}</small
              >
              <small v-else-if="accountStatus">{{
                showChooser ? shared("unknown") : accountStatus
              }}</small>
              <small v-if="codex && (help || state.state === 'signed_out')">{{
                t("loginHint", { command: "codex login" })
              }}</small>
            </div>
            <div class="antigravity-actions">
              <template v-if="pi">
                <button
                  type="button"
                  :class="
                    canReuse
                      ? 'dialog-primary-button'
                      : 'dialog-secondary-button'
                  "
                  :disabled="loginDisabled || !canReuse"
                  :title="!canReuse ? piT('requiresCodex') : undefined"
                  @click="piLogin('reuse-codex-auth')"
                >
                  {{
                    piT(operation === "reuse-codex-auth" ? "reusing" : "reuse")
                  }}
                </button>
                <button
                  v-if="signingIn"
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="operation === 'cancel-login'"
                  @click="change('cancel-login')"
                >
                  {{
                    operation === "cancel-login"
                      ? shared("cancelling")
                      : piT("cancelLogin")
                  }}
                </button>
                <button
                  v-else
                  type="button"
                  :class="
                    canReuse
                      ? 'dialog-secondary-button'
                      : 'dialog-primary-button'
                  "
                  :disabled="loginDisabled"
                  @click="piLogin('login-chatgpt')"
                >
                  {{ piT("login") }}
                </button>
              </template>
              <button
                v-if="codex && state.state === 'ready'"
                type="button"
                class="dialog-secondary-button"
                :aria-expanded="help"
                @click="help = !help"
              >
                {{ t("login") }}
              </button>
              <button
                v-if="codex && accounts && state.version"
                type="button"
                class="dialog-primary-button"
                :disabled="pending"
                @click="manageAccount('add')"
              >
                {{
                  t(
                    operation === "add" ? "updating" : "addAccount",
                    operation === "add" ? { name } : undefined
                  )
                }}
              </button>
            </div>
          </div>
          <template v-if="codex && accounts">
            <div
              v-for="profile in otherAccounts"
              :key="profile.id"
              class="settings-item antigravity-row"
            >
              <div class="settings-item-text">
                <strong>{{ profile.account ?? t("current") }}</strong>
                <small>{{ t(profile.state) }}</small>
              </div>
              <div class="antigravity-actions">
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="pending"
                  @click="manageAccount('switch', profile.id)"
                >
                  {{ t("switchAccount") }}
                </button>
                <button
                  v-if="profile.id !== 'system'"
                  type="button"
                  class="dialog-secondary-button account-remove"
                  :disabled="pending"
                  @click="manageAccount('remove', profile.id)"
                >
                  {{ t("removeAccount") }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </section>
      <section v-if="!pi" class="settings-group">
        <h2 class="settings-group-title">{{ shared("quota") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>{{ shared("quotaTitle") }}</strong>
              <small>{{ quotaStatus }}</small>
            </div>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="
                pending ||
                quotaDisabled ||
                !state.version ||
                state.state === 'changed'
              "
              @click="change('detect')"
            >
              {{ shared("quotaRefresh") }}
            </button>
          </div>
          <AgentQuotaGroup
            v-if="quotaGroup"
            :group="quotaGroup"
            :precise="!codex"
          />
        </div>
      </section>
      <section class="settings-group">
        <h2 class="settings-group-title">{{ shared("modelList") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text">
              <strong>{{ shared("models") }}</strong>
              <small>{{
                state.checkedAt
                  ? shared("modelSummary", {
                      count: state.models.length,
                      time: antigravityTime(state.checkedAt)
                    })
                  : t("count", { count: state.models.length })
              }}</small>
            </div>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="busy || !state.version || state.state === 'changed'"
              @click="change('detect')"
            >
              {{ t("refresh") }}
            </button>
          </div>
          <ExternalAgentDefaultList
            :provider="provider"
            :models="state.models"
            :disabled="pi && (busy || state.state !== 'ready')"
            @update="emit('updateDefaultAgent', $event)"
          />
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./local-agent-settings.css"></style>

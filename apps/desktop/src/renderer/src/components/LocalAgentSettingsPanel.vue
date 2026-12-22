<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  ExternalAgentSelection,
  LocalAgentProvider
} from "@deepwrite/contracts/renderer";
import {
  localAgentT as t,
  localNames,
  useLocalAgentSetup
} from "../composables/useLocalAgentSetup";
import { antigravityTime } from "../composables/antigravityLabels";
import { antigravitySettingsT as shared } from "./antigravitySettingsLabels";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AgentQuotaGroup from "./AgentQuotaGroup.vue";
import ExternalAgentDefaultList from "./ExternalAgentDefaultList.vue";
import { useSettingsStore } from "../stores/settingsStore";

const props = defineProps<{ provider: LocalAgentProvider }>();
const emit = defineEmits<{
  updateDefaultAgent: [selection: ExternalAgentSelection | null];
}>();
const settings = useSettingsStore();
const { state, pending, change, manageAccount } = useLocalAgentSetup(
  props.provider
);
const name = localNames[props.provider];
const codex = props.provider === "codex";
const help = ref(false);
const accountAction = ref("");
const accounts = computed(() => state.value?.accounts);
const activeAccountId = computed(() => accounts.value?.activeId ?? "system");
const otherAccounts = computed(
  () =>
    accounts.value?.profiles.filter(
      (profile) => profile.id !== activeAccountId.value
    ) ?? []
);
async function accountChange(action: "add" | "switch" | "remove", id?: string) {
  if (pending.value || accountAction.value) return;
  accountAction.value = action;
  try {
    await manageAccount(action, id);
  } finally {
    accountAction.value = "";
  }
}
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
  : "https://code.claude.com/docs/en/setup";
const accountStatus = computed(() => {
  const result = state.value;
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
    <p class="antigravity-intro">{{ t("intro", { name }) }}</p>
    <section class="settings-group">
      <h2 class="settings-group-title">{{ shared("enable") }}</h2>
      <div class="settings-card">
        <label class="settings-item">
          <span class="settings-item-text"
            ><strong>{{ t("enable", { name }) }}</strong
            ><small>{{
              pending ? shared("detecting") : t("hint", { name })
            }}</small></span
          >
          <AgentTeamSwitch
            :model-value="Boolean(state?.enabled)"
            :disabled="!state || pending"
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
              ><small>{{ t("proxy") }}</small></span
            >
            <AgentTeamSwitch
              :model-value="state.useSystemProxy"
              :label="shared('systemProxy')"
              :disabled="pending"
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
                  >{{ shared("installed") }} <code>{{ state.version }}</code> ·
                  {{ shared("local") }}</template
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
                :disabled="pending"
                @click="change('select')"
              >
                {{ t("choose") }}
              </button>
              <button
                v-if="state.pinned"
                class="dialog-secondary-button"
                type="button"
                :disabled="pending"
                @click="change('auto')"
              >
                {{ t("automatic") }}
              </button>
              <button
                v-if="state.version"
                class="dialog-secondary-button"
                type="button"
                :disabled="pending"
                @click="change('update')"
              >
                {{ pending ? t("updating", { name }) : t("update", { name }) }}
              </button>
              <button
                class="dialog-secondary-button"
                type="button"
                :disabled="pending"
                @click="change('detect')"
              >
                {{
                  state.state === "changed" ? t("confirm") : shared("detect")
                }}
              </button>
            </div>
          </div>
        </div>
      </section>
      <section class="settings-group">
        <h2 class="settings-group-title">
          {{ t("account", { name: codex ? "ChatGPT" : "Claude" }) }}
        </h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong class="account-heading"
                >{{ t("current") }}
                <span v-if="state.account" class="antigravity-account-email">
                  · {{ state.account }}</span
                ><span v-if="state.state === 'ready'" class="account-badge">{{
                  t("ready")
                }}</span></strong
              >
              <small
                v-if="state.state === 'ready' && state.checkedAt"
                class="antigravity-status"
                data-tone="success"
                >{{ accountStatus }}</small
              >
              <small v-else>{{
                showChooser ? shared("unknown") : accountStatus
              }}</small>
              <small v-if="codex && (help || state.state === 'signed_out')">{{
                t("loginHint", { command: "codex login" })
              }}</small>
            </div>
            <div class="antigravity-actions">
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
                :disabled="pending || Boolean(accountAction)"
                @click="accountChange('add')"
              >
                {{
                  t(
                    accountAction === "add" ? "updating" : "addAccount",
                    accountAction === "add" ? { name } : undefined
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
                  :disabled="pending || Boolean(accountAction)"
                  @click="accountChange('switch', profile.id)"
                >
                  {{ t("switchAccount") }}
                </button>
                <button
                  v-if="profile.id !== 'system'"
                  type="button"
                  class="dialog-secondary-button account-remove"
                  :disabled="pending || Boolean(accountAction)"
                  @click="accountChange('remove', profile.id)"
                >
                  {{ t("removeAccount") }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </section>
      <section class="settings-group">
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
              :disabled="pending || !state.version || state.state === 'changed'"
              @click="change('detect')"
            >
              {{ t("refresh") }}
            </button>
          </div>
          <ExternalAgentDefaultList
            :provider="provider"
            :models="state.models"
            @update="emit('updateDefaultAgent', $event)"
          />
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./local-agent-settings.css"></style>

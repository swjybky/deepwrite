<script setup lang="ts">
import { formatBytes } from "@deepwrite/shared";
import {
  computed,
  defineAsyncComponent,
  onMounted,
  reactive,
  ref,
  watch
} from "vue";
import {
  antigravityCatalogEmptyKey,
  antigravityErrorText,
  antigravityRefreshFailure,
  antigravityTime,
  antigravityT
} from "../composables/antigravityLabels";
import { useAntigravitySetup } from "../composables/useAntigravitySetup";
import { useSettingsStore } from "../stores/settingsStore";
import { uiMessage } from "../ui-feedback";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import { antigravitySettingsT as t } from "./antigravitySettingsLabels";

const AntigravityLoginDialog = defineAsyncComponent(
  () => import("./AntigravityLoginDialog.vue")
);
const emit = defineEmits<{ updateEnabled: [value: boolean] }>();
const settings = useSettingsStore();
const { api, setup, request, loadCatalog } = useAntigravitySetup();
const enabled = computed(
  () => settings.generalSettings.experimentalAntigravity
);
const active = computed(() => enabled.value && setup.value?.enabled === true);
const loginOpen = ref(false);
const modelSection = ref<HTMLElement | null>(null);
const modelsInView = ref(false);
let autoRequested = false;
const loginBusy = computed(
  () => loginOpen.value || setup.value?.loginActive === true
);

type Action =
  | "detect"
  | "checkUpdate"
  | "download"
  | "cancelDownload"
  | "install"
  | "verifyAccount"
  | "refresh";
const pending = reactive(new Set<Action>());
async function run(action: Action) {
  if (!api || !active.value || pending.has(action)) return;
  pending.add(action);
  try {
    if (action === "refresh") await loadCatalog("refresh");
    else await request(() => api[action]());
  } catch (cause) {
    uiMessage.error(antigravityErrorText(cause));
  } finally {
    pending.delete(action);
  }
}

onMounted(() => {
  if (api)
    void request(() => api.setupState()).catch((cause: unknown) => {
      uiMessage.error(antigravityErrorText(cause));
    });
});
watch(
  modelSection,
  (element, _, onCleanup) => {
    modelsInView.value = false;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      modelsInView.value = entries.some(({ isIntersecting }) => isIntersecting);
    });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  },
  { flush: "post" }
);
watch([active, modelsInView], ([isActive, visible]) => {
  if (!isActive) {
    autoRequested = false;
    loginOpen.value = false;
    return;
  }
  if (!visible || autoRequested) return;
  autoRequested = true;
  const catalog = setup.value?.catalog;
  if (catalog && !catalog.fetchedAt && !catalog.autoAttempted)
    void loadCatalog("auto");
});

const executable = computed(() => setup.value?.executable);
const executableState = computed(() => executable.value?.state ?? "unknown");
const executableLabels = {
  unknown: "unknown",
  checking: "detecting",
  missing: "missing",
  too_old: "tooOld",
  ready: "installed"
} as const;
const executableLabel = computed(() =>
  t(executableLabels[executableState.value])
);
const accountNeedsUpdate = computed(
  () =>
    executableState.value === "too_old" ||
    executable.value?.supportsLogin === false
);
const executableTone = computed(() =>
  executableState.value === "ready"
    ? "success"
    : executableState.value === "missing" || executableState.value === "too_old"
      ? "warning"
      : undefined
);
const install = computed(() => setup.value?.install);
const installState = computed(() => install.value?.state ?? "idle");
const showLocal = computed(() => executable.value?.source === "local");
const progress = computed(() => {
  const total = install.value?.totalBytes;
  return total
    ? Math.min(
        100,
        Math.floor(((install.value?.receivedBytes ?? 0) * 100) / total)
      )
    : undefined;
});
const installFailure = computed(() => {
  const { error, retry } = install.value ?? {};
  return t(
    retry === "install" || error === "checksum"
      ? "installFailed"
      : retry === "download"
        ? "downloadFailed"
        : "checkFailed",
    { reason: t(error ?? "other") }
  );
});
const checkInAccount = computed(() =>
  Boolean(
    setup.value?.platformSupported &&
    accountNeedsUpdate.value &&
    (installState.value === "idle" ||
      installState.value === "up_to_date" ||
      installState.value === "checking" ||
      (installState.value === "failed" && !install.value?.retry))
  )
);

const runtimeAction = computed<{ action: Action; label: string } | undefined>(
  () => {
    if (!setup.value?.platformSupported) return;
    const { version, error, retry } = install.value ?? {};
    switch (installState.value) {
      case "checking":
        return checkInAccount.value
          ? undefined
          : { action: "checkUpdate", label: t("checking") };
      case "downloading":
        return {
          action: "cancelDownload",
          label: t(pending.has("cancelDownload") ? "cancelling" : "cancel")
        };
      case "installing":
        return { action: "install", label: t("installing") };
      case "downloaded":
        return {
          action: "install",
          label: t(
            executableState.value === "ready" && !showLocal.value
              ? "installUpdate"
              : "install"
          )
        };
      case "update_available":
        if (!showLocal.value)
          return {
            action: "download",
            label: version ? t("downloadVersion", { version }) : t("download")
          };
        break;
      case "failed":
        if (retry === "install")
          return { action: "install", label: t("retryInstall") };
        if (retry === "download")
          return {
            action: "download",
            label: t(error === "checksum" ? "redownload" : "retryDownload")
          };
        return checkInAccount.value
          ? undefined
          : { action: "checkUpdate", label: t("retry") };
    }
    if (executableState.value === "ready" && !checkInAccount.value)
      return { action: "checkUpdate", label: t("checkUpdate") };
    if (
      executableState.value === "missing" ||
      executableState.value === "too_old"
    )
      return showLocal.value
        ? undefined
        : {
            action: "download",
            label: t(
              executableState.value === "too_old"
                ? "installManaged"
                : "download"
            )
          };
    return undefined;
  }
);
const installBlocked = computed(
  () =>
    runtimeAction.value?.action === "install" && setup.value?.runActive === true
);
const detecting = computed(
  () => executableState.value === "checking" || pending.has("detect")
);
const downloading = computed(
  () => installState.value === "downloading" || pending.has("download")
);
const installing = computed(
  () => installState.value === "installing" || pending.has("install")
);
const checkingUpdate = computed(
  () => installState.value === "checking" || pending.has("checkUpdate")
);
const showInstallManaged = computed(
  () =>
    setup.value?.platformSupported &&
    showLocal.value &&
    (installState.value === "idle" ||
      installState.value === "up_to_date" ||
      installState.value === "update_available" ||
      installState.value === "checking" ||
      (installState.value === "failed" && !install.value?.retry))
);
const account = computed(() => setup.value?.account);
const accountState = computed(() => account.value?.state ?? "unknown");
const accountChecking = computed(
  () => pending.has("verifyAccount") || accountState.value === "checking"
);
const accountReady = computed(
  () => executableState.value === "ready" && !accountNeedsUpdate.value
);
const accountLabel = computed(() => {
  if (accountChecking.value) return t("accountChecking");
  if (accountNeedsUpdate.value) return t("updateFirst");
  if (
    accountState.value === "unsupported" ||
    executableState.value === "missing"
  )
    return t("installFirst");
  switch (accountState.value) {
    case "signed_in":
      return account.value?.lastVerifiedAt
        ? t("verifiedAt", {
            time: antigravityTime(account.value.lastVerifiedAt)
          })
        : t("signedIn");
    case "signed_out":
      return t("signedOut");
    case "unreachable":
      return t("unreachable");
    default:
      return t("accountUnknown");
  }
});
const accountTone = computed(() =>
  accountChecking.value
    ? undefined
    : {
        signed_in: "success",
        signed_out: "warning",
        unreachable: "danger",
        unsupported: "warning",
        unknown: undefined,
        checking: undefined
      }[accountState.value]
);
const catalog = computed(() => setup.value?.catalog);
const fetchedAt = computed(() => catalog.value?.fetchedAt);
const refreshing = computed(() =>
  Boolean(catalog.value?.fetching || pending.has("refresh"))
);
const catalogError = computed(() => {
  const error = catalog.value?.lastRefreshError;
  if (!error) return "";
  if (!fetchedAt.value) {
    if (
      accountState.value === "signed_in" &&
      account.value?.lastLoginAt &&
      account.value.lastLoginAt >= error.at
    )
      return "";
    return antigravityRefreshFailure(antigravityT(error.reason));
  }
  return antigravityRefreshFailure(antigravityT(error.reason), fetchedAt.value);
});
</script>

<template>
  <div class="antigravity-settings">
    <h1 class="settings-title antigravity-title">
      Antigravity <span>{{ t("experimental") }}</span>
    </h1>
    <p class="antigravity-intro">{{ t("intro") }}</p>

    <section class="settings-group">
      <h2 class="settings-group-title">{{ t("enable") }}</h2>
      <div class="settings-card">
        <label class="settings-item">
          <span class="settings-item-text">
            <strong>{{ t("useInFiction") }}</strong>
            <small>{{ t("enableHint") }}</small>
          </span>
          <AgentTeamSwitch
            :model-value="enabled"
            :disabled="!api || !settings.generalSettingsLoaded"
            :label="t('useInFiction')"
            @update:model-value="emit('updateEnabled', $event)"
          />
        </label>
      </div>
    </section>

    <template v-if="enabled">
      <section class="settings-group">
        <h2 class="settings-group-title">{{ t("runtime") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>Antigravity CLI</strong>
              <small class="antigravity-status" :data-tone="executableTone">
                {{ executableLabel }}
                <code v-if="executable?.version" :title="executable.version">{{
                  executable.version
                }}</code>
                <template v-if="executable?.source">
                  · {{ t(executable.source) }}</template
                >
              </small>
              <small v-if="setup && !setup.platformSupported">{{
                t("unsupported")
              }}</small>
              <small
                v-else-if="installState === 'up_to_date' && install?.checkedAt"
              >
                {{
                  t("upToDate", { time: antigravityTime(install.checkedAt) })
                }}
              </small>
              <small
                v-else-if="installState === 'failed'"
                class="antigravity-status"
                data-tone="danger"
              >
                {{ installFailure }}
              </small>
              <small
                v-else-if="
                  downloading ||
                  installing ||
                  installState === 'downloaded' ||
                  installState === 'update_available'
                "
              >
                {{
                  t(
                    downloading
                      ? "downloading"
                      : installing
                        ? "installing"
                        : installState === "downloaded"
                          ? "downloaded"
                          : "updateAvailable"
                  )
                }}
                <code v-if="install?.version" :title="install.version">{{
                  install.version
                }}</code>
                <template v-if="downloading && progress !== undefined">
                  · {{ progress }}% ({{
                    formatBytes(install?.receivedBytes ?? 0)
                  }}
                  / {{ formatBytes(install?.totalBytes) }})
                </template>
                <template v-else-if="downloading && install?.receivedBytes">
                  · {{ formatBytes(install.receivedBytes) }}
                </template>
              </small>
              <progress
                v-if="downloading"
                :value="progress"
                max="100"
                :aria-label="t('downloading')"
              />
              <small v-if="installBlocked">{{ t("runActive") }}</small>
            </div>
            <div class="antigravity-actions">
              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="!active || detecting || loginBusy || installing"
                @click="run('detect')"
              >
                {{ t(detecting ? "detecting" : "detect") }}
              </button>
              <button
                v-if="runtimeAction"
                type="button"
                :class="
                  runtimeAction.action === 'checkUpdate' ||
                  runtimeAction.action === 'cancelDownload'
                    ? 'dialog-secondary-button'
                    : 'dialog-primary-button'
                "
                :disabled="
                  !active ||
                  pending.has(runtimeAction.action) ||
                  (runtimeAction.action === 'checkUpdate' && checkingUpdate) ||
                  (runtimeAction.action === 'install' &&
                    (installing ||
                      installBlocked ||
                      loginBusy ||
                      refreshing ||
                      accountChecking ||
                      detecting))
                "
                @click="run(runtimeAction.action)"
              >
                {{
                  runtimeAction.action === "checkUpdate" && checkingUpdate
                    ? t("checking")
                    : runtimeAction.action === "install" && installing
                      ? t("installing")
                      : runtimeAction.action === "download" && downloading
                        ? t("downloading")
                        : runtimeAction.label
                }}
              </button>
            </div>
          </div>
          <div v-if="showLocal" class="settings-item antigravity-row">
            <span class="settings-item-text"
              ><small>{{ t("localHint") }}</small></span
            >
            <div v-if="showInstallManaged" class="antigravity-actions">
              <button
                type="button"
                class="dialog-primary-button"
                :disabled="!active || downloading || checkingUpdate"
                @click="run('download')"
              >
                {{ t(downloading ? "downloading" : "installManaged") }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h2 class="settings-group-title">{{ t("googleAccount") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text">
              <strong>{{ t("signInStatus") }}</strong>
              <small
                class="antigravity-status"
                :data-tone="accountTone"
                aria-live="polite"
                >{{ accountLabel }}</small
              >
            </div>
            <div class="antigravity-actions">
              <button
                v-if="accountReady && accountState !== 'signed_out'"
                type="button"
                :class="
                  accountState === 'signed_in' || loginBusy
                    ? 'dialog-secondary-button'
                    : 'dialog-primary-button'
                "
                :disabled="
                  !active ||
                  accountChecking ||
                  loginBusy ||
                  refreshing ||
                  installing
                "
                @click="run('verifyAccount')"
              >
                {{
                  t(
                    accountChecking && !loginBusy
                      ? "accountChecking"
                      : accountState === "unreachable"
                        ? "retry"
                        : "verifyAccount"
                  )
                }}
              </button>
              <button
                v-if="
                  accountReady &&
                  (accountState === 'signed_in' ||
                    accountState === 'signed_out' ||
                    loginBusy)
                "
                type="button"
                class="dialog-primary-button"
                :disabled="
                  !active ||
                  loginBusy ||
                  refreshing ||
                  accountChecking ||
                  installing ||
                  setup?.runActive
                "
                @click="loginOpen = true"
              >
                {{ t(accountState === "signed_in" ? "relogin" : "login") }}
              </button>
              <button
                v-if="checkInAccount"
                type="button"
                class="dialog-secondary-button"
                :disabled="
                  !active || checkingUpdate || downloading || installing
                "
                @click="run('checkUpdate')"
              >
                {{
                  t(
                    checkingUpdate
                      ? "checking"
                      : installState === "failed"
                        ? "retry"
                        : "checkUpdate"
                  )
                }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section ref="modelSection" class="settings-group">
        <h2 class="settings-group-title">{{ t("modelList") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>{{ t("models") }}</strong>
              <small v-if="fetchedAt">{{
                t("modelSummary", {
                  count: catalog?.models.length ?? 0,
                  time: antigravityTime(fetchedAt)
                })
              }}</small>
              <small v-else-if="!catalogError">{{
                antigravityT(antigravityCatalogEmptyKey(setup))
              }}</small>
              <small
                v-if="catalog?.notice"
                class="antigravity-status"
                data-tone="warning"
                >{{ antigravityT(catalog.notice) }}</small
              >
              <small
                v-if="catalogError"
                class="antigravity-status"
                data-tone="danger"
                >{{ catalogError }}</small
              >
            </div>
            <div class="antigravity-actions">
              <button
                type="button"
                class="dialog-primary-button"
                :disabled="
                  !active ||
                  !accountReady ||
                  refreshing ||
                  loginBusy ||
                  installing ||
                  accountChecking
                "
                @click="run('refresh')"
              >
                {{ antigravityT(refreshing ? "refreshing" : "refresh") }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <AntigravityLoginDialog v-if="loginOpen" @close="loginOpen = false" />
    </template>
  </div>
</template>

<style scoped src="./settings-page.css"></style>
<style scoped>
.antigravity-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}

.antigravity-title span {
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 0.714286rem;
  font-weight: 620;
  letter-spacing: normal;
}

.antigravity-intro {
  max-width: 760px;
  margin: 0 0 36px;
  color: var(--text-secondary);
}

.antigravity-row {
  flex-wrap: wrap;
  cursor: default;
}

.antigravity-row .settings-item-text {
  min-width: min(200px, 100%);
}

.antigravity-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
  margin-inline-start: auto;
  min-width: 0;
}

.antigravity-status::before {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-inline-end: 5px;
  border-radius: 50%;
  background: var(--text-tertiary);
  content: "";
  vertical-align: 0.04em;
}

.antigravity-status[data-tone="success"]::before {
  background: var(--success);
}
.antigravity-status[data-tone="warning"]::before {
  background: var(--warning);
}
.antigravity-status[data-tone="danger"]::before {
  background: var(--danger);
}

.antigravity-row code {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  font-family: var(--code-font);
  font-size: var(--code-font-size);
  text-overflow: ellipsis;
  vertical-align: bottom;
  white-space: nowrap;
}

.antigravity-row progress {
  width: min(100%, 360px);
  height: 4px;
  margin-top: 4px;
  border: 0;
  border-radius: 2px;
  background: var(--surface-selected);
  appearance: none;
}

.antigravity-row progress::-webkit-progress-bar {
  border-radius: 2px;
  background: var(--surface-selected);
}

.antigravity-row progress::-webkit-progress-value {
  border-radius: 2px;
  background: var(--accent);
}
</style>

<script setup lang="ts">
import type {
  AntigravityUsageBucket,
  AntigravityUsageFailureReason,
  AntigravityUsageResult
} from "@deepwrite/contracts";
import { formatBytes } from "@deepwrite/shared";
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onUnmounted,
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
const emit = defineEmits<{
  updateEnabled: [value: boolean];
  updateUseSystemProxy: [value: boolean];
}>();
const settings = useSettingsStore();
const { api, setup, request, loadCatalog } = useAntigravitySetup();
const enabled = computed(
  () => settings.generalSettings.experimentalAntigravity
);
const useSystemProxy = computed(
  () => settings.generalSettings.experimentalAntigravitySystemProxy
);
const active = computed(() => enabled.value && setup.value?.enabled === true);
const loginOpen = ref(false);
const isolatedLogin = ref(false);
const accounts = computed(() => setup.value?.accounts);
const activeId = computed(() => accounts.value?.activeId ?? "system");
const activeLabel = computed(() =>
  activeId.value === "system"
    ? t("systemAccount")
    : (accounts.value?.profiles.find((p) => p.id === activeId.value)?.email ??
      t("privateAccount", { id: activeId.value.slice(0, 6) }))
);
const otherAccounts = computed(
  () => accounts.value?.profiles.filter((p) => p.id !== activeId.value) ?? []
);
const removing = ref("");
const tokenOpen = ref(false);
const tokenInput = ref<HTMLInputElement>();
const accountAction = ref("");
const accountBlocked = computed(
  () =>
    !active.value ||
    loginBusy.value ||
    refreshing.value ||
    accountChecking.value ||
    installing.value ||
    setup.value?.runActive ||
    Boolean(accountAction.value)
);
function openLogin(isolated: boolean) {
  isolatedLogin.value = isolated;
  tokenOpen.value = false;
  removing.value = "";
  loginOpen.value = true;
}
async function manageAccount(
  action: "importAccount" | "switchAccount" | "removeAccount",
  value: string
) {
  if (!api || accountBlocked.value || !value) return;
  accountAction.value = action;
  if (tokenInput.value) tokenInput.value.value = "";
  removing.value = "";
  try {
    await request(() => api[action](value));
    tokenOpen.value = false;
    if (action === "importAccount") uiMessage.success(t("imported"));
  } catch (cause) {
    uiMessage.error(antigravityErrorText(cause));
  } finally {
    accountAction.value = "";
  }
}
const modelSection = ref<HTMLElement | null>(null);
const modelsInView = ref(false);
let autoRequested = false;
const loginBusy = computed(
  () =>
    loginOpen.value ||
    setup.value?.loginActive === true ||
    accounts.value?.changing === true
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
watch(
  [active, modelsInView, activeId],
  ([isActive, visible, id], [wasActive, , previousId]) => {
    if (!isActive) {
      autoRequested = false;
      loginOpen.value = false;
      return;
    }
    const switched = wasActive && id !== previousId;
    if (!switched && (!visible || autoRequested)) return;
    autoRequested = true;
    const catalog = setup.value?.catalog;
    if (catalog && !catalog.fetchedAt && !catalog.autoAttempted)
      void loadCatalog("auto");
  }
);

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
const usingLocal = computed(
  () => showLocal.value && executableState.value === "ready"
);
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
    if (!setup.value?.platformSupported || usingLocal.value) return;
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
  () =>
    installState.value === "downloading" ||
    (!usingLocal.value && pending.has("download"))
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
    !usingLocal.value &&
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
const accountEmail = computed(() =>
  !accountChecking.value && accountState.value === "signed_in"
    ? account.value?.email
    : undefined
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

const usageData = ref<Extract<
  AntigravityUsageResult,
  { state: "ready" }
> | null>(null);
const usageError = ref<AntigravityUsageFailureReason | null>(null);
const usageLoading = ref(false);
let usageAutoRequested = false;
let usageRequestSeq = 0;

const usageFailureKeys = {
  not_installed: "quotaNotInstalled",
  unsupported: "quotaUnsupported",
  sign_in_required: "quotaSignInRequired",
  timeout: "quotaTimeout",
  network: "quotaNetwork",
  parse_failed: "quotaParseFailed",
  command_failed: "quotaCommandFailed"
} as const satisfies Record<AntigravityUsageFailureReason, string>;

const usageErrorTone = computed(() =>
  usageError.value === "sign_in_required" ||
  usageError.value === "not_installed" ||
  usageError.value === "unsupported"
    ? "warning"
    : "danger"
);

const usageErrorText = computed(() => {
  if (!usageError.value) return "";
  const reason = t(usageFailureKeys[usageError.value]);
  return usageData.value
    ? t("quotaKept", {
        reason,
        time: antigravityTime(usageData.value.fetchedAt)
      })
    : t("quotaFailed", { reason });
});

const MODELS_PREFIX = /^Models within this group:\s*/iu;

function quotaGroupSubtitle(description?: string) {
  if (!description) return "";
  if (MODELS_PREFIX.test(description)) {
    const models = description.replace(MODELS_PREFIX, "").trim();
    return models ? t("quotaGroupModels", { models }) : "";
  }
  return description;
}

function quotaPercent(fraction: number) {
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}

function quotaBucketTone(fraction: number) {
  const percent = quotaPercent(fraction);
  if (percent < 20) return "danger";
  if (percent < 50) return "warning";
  return "success";
}

function quotaBucketLabel(bucket: AntigravityUsageBucket) {
  if (bucket.window === "weekly") return t("quotaWindowWeekly");
  if (bucket.window === "5h") return t("quotaWindow5h");
  return bucket.name;
}

function quotaBucketDetail(bucket: AntigravityUsageBucket) {
  if (bucket.resetAt)
    return t("quotaResetAt", { time: antigravityTime(bucket.resetAt) });
  if (bucket.remainingFraction >= 1) return t("quotaFull");
  return bucket.description ?? "";
}

async function refreshUsage() {
  if (!api || !active.value || usageLoading.value) return;
  const seq = ++usageRequestSeq;
  usageLoading.value = true;
  try {
    const result = await api.usage();
    if (seq !== usageRequestSeq) return;
    if (result.state === "ready") {
      usageData.value = result;
      usageError.value = null;
    } else {
      usageError.value = result.reason;
    }
  } catch (cause) {
    if (seq !== usageRequestSeq) return;
    usageError.value = "command_failed";
    uiMessage.error(antigravityErrorText(cause));
  } finally {
    if (seq === usageRequestSeq) usageLoading.value = false;
  }
}

watch(
  [
    active,
    executableState,
    accountState,
    activeId,
    () => account.value?.lastLoginAt
  ],
  ([isActive, execState, accState, id, loginAt], previous) => {
    const changed =
      previous.length > 0 && (id !== previous[3] || loginAt !== previous[4]);
    if (!isActive || changed) {
      usageAutoRequested = false;
      usageRequestSeq += 1;
      usageData.value = null;
      usageError.value = null;
      usageLoading.value = false;
      if (!isActive) {
        tokenOpen.value = false;
        removing.value = "";
        return;
      }
    }
    if (usageAutoRequested) return;
    if (execState === "ready" && accState !== "signed_out") {
      usageAutoRequested = true;
      void refreshUsage();
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  usageRequestSeq += 1;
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
        <h2 class="settings-group-title">{{ t("networkSection") }}</h2>
        <div class="settings-card">
          <label class="settings-item">
            <span class="settings-item-text">
              <strong>{{ t("systemProxy") }}</strong>
              <small>{{ t("systemProxyHint") }}</small>
            </span>
            <AgentTeamSwitch
              :model-value="useSystemProxy"
              :disabled="!api || !settings.generalSettingsLoaded"
              :label="t('systemProxy')"
              @update:model-value="emit('updateUseSystemProxy', $event)"
            />
          </label>
        </div>
      </section>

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
              <small v-if="setup && !setup.platformSupported && !usingLocal">{{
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
              ><small>{{
                t(usingLocal ? "localInUseHint" : "localHint")
              }}</small></span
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
              <strong class="account-heading"
                >{{ accounts ? activeLabel : t("signInStatus") }}
                <span v-if="accounts" class="account-badge">{{
                  t("activeAccount")
                }}</span></strong
              >
              <small
                class="antigravity-status"
                :data-tone="accountTone"
                aria-live="polite"
                >{{ accountLabel }}</small
              >
              <small
                v-if="accountEmail && activeId === 'system'"
                class="antigravity-account-email"
                :title="accountEmail"
                >{{ t("signedInEmail", { email: accountEmail }) }}</small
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
                @click="openLogin(activeId !== 'system')"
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
          <div
            v-for="profile in otherAccounts"
            :key="profile.id"
            class="settings-item antigravity-row"
          >
            <div class="settings-item-text antigravity-account-email">
              <strong>{{
                profile.id === "system"
                  ? t("systemAccount")
                  : (profile.email ??
                    t("privateAccount", { id: profile.id.slice(0, 6) }))
              }}</strong>
              <small v-if="profile.id === 'system' && profile.email">{{
                profile.email
              }}</small>
              <small v-if="removing === profile.id">{{
                t("removeHint")
              }}</small>
              <small v-else>{{
                t(
                  profile.state === "signed_in"
                    ? "signedIn"
                    : profile.state === "signed_out"
                      ? "signedOut"
                      : profile.state === "unreachable"
                        ? "unreachable"
                        : "accountUnknown"
                )
              }}</small>
            </div>
            <div class="antigravity-actions">
              <template v-if="removing === profile.id">
                <button
                  type="button"
                  class="dialog-secondary-button"
                  @click="removing = ''"
                >
                  {{ t("cancel") }}
                </button>
                <button
                  type="button"
                  class="dialog-secondary-button account-remove"
                  :disabled="accountBlocked"
                  @click="manageAccount('removeAccount', profile.id)"
                >
                  {{ t("confirmRemove") }}
                </button>
              </template>
              <template v-else>
                <button
                  v-if="profile.id !== 'system'"
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="accountBlocked"
                  @click="removing = profile.id"
                >
                  {{ t("removeAccount") }}
                </button>
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="
                    accountBlocked ||
                    (profile.id !== 'system' && !accounts?.supported)
                  "
                  @click="manageAccount('switchAccount', profile.id)"
                >
                  {{ t("switchAccount") }}
                </button>
              </template>
            </div>
          </div>
          <div
            v-if="accounts && accountReady"
            class="settings-item antigravity-row"
          >
            <div class="settings-item-text">
              <small>{{
                t(
                  !accounts.supported
                    ? "updateHint"
                    : setup?.runActive
                      ? "busyHint"
                      : "addHint"
                )
              }}</small>
            </div>
            <div v-if="accounts.supported" class="antigravity-actions">
              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="accountBlocked"
                :aria-expanded="tokenOpen"
                @click="
                  tokenOpen = !tokenOpen;
                  removing = '';
                "
              >
                {{ t("importToken") }}
              </button>
              <button
                type="button"
                class="dialog-primary-button"
                :disabled="accountBlocked"
                @click="openLogin(true)"
              >
                {{ t("addAccount") }}
              </button>
            </div>
          </div>
          <form
            v-if="tokenOpen"
            class="settings-item antigravity-row"
            @submit.prevent="
              manageAccount('importAccount', tokenInput?.value.trim() ?? '')
            "
          >
            <label class="settings-item-text model-form-grid account-token">
              <span class="model-field-label">{{ t("tokenLabel") }}</span>
              <input
                ref="tokenInput"
                type="password"
                autocomplete="off"
                required
                maxlength="8192"
                :disabled="accountBlocked"
              />
              <small>{{ t("tokenHint") }}</small>
            </label>
            <div class="antigravity-actions">
              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="accountBlocked"
                @click="tokenOpen = false"
              >
                {{ t("cancel") }}
              </button>
              <button
                type="submit"
                class="dialog-primary-button"
                :disabled="accountBlocked"
              >
                {{
                  t(
                    accountAction === "importAccount"
                      ? "importing"
                      : "confirmImport"
                  )
                }}
              </button>
            </div>
          </form>
        </div>
      </section>

      <section class="settings-group">
        <h2 class="settings-group-title">{{ t("quota") }}</h2>
        <div class="settings-card">
          <div class="settings-item antigravity-row">
            <div class="settings-item-text" aria-live="polite">
              <strong>{{ t("quotaTitle") }}</strong>
              <small v-if="usageLoading">{{ t("quotaRefreshing") }}</small>
              <small v-else-if="usageData && !usageErrorText">{{
                t("quotaUpdatedAt", {
                  time: antigravityTime(usageData.fetchedAt)
                })
              }}</small>
              <small v-else-if="!usageData && !usageErrorText">{{
                executableState === "missing"
                  ? t("quotaNotInstalled")
                  : executableState === "too_old"
                    ? t("quotaUnsupported")
                    : t("quotaIdle")
              }}</small>
              <small
                v-if="usageErrorText"
                class="antigravity-status"
                :data-tone="usageErrorTone"
                >{{ usageErrorText }}</small
              >
            </div>
            <div class="antigravity-actions">
              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="
                  !active ||
                  usageLoading ||
                  detecting ||
                  installing ||
                  loginBusy ||
                  executableState === 'missing' ||
                  executableState === 'too_old'
                "
                @click="refreshUsage"
              >
                {{ t(usageLoading ? "quotaRefreshing" : "quotaRefresh") }}
              </button>
            </div>
          </div>

          <template v-if="usageData">
            <div
              v-for="group in usageData.groups"
              :key="group.name"
              class="settings-item antigravity-quota-group"
            >
              <div class="antigravity-quota-group-header">
                <strong>{{ group.name }}</strong>
                <small v-if="quotaGroupSubtitle(group.description)">{{
                  quotaGroupSubtitle(group.description)
                }}</small>
              </div>
              <div class="antigravity-quota-buckets">
                <div
                  v-for="bucket in group.buckets"
                  :key="bucket.id"
                  class="antigravity-quota-bucket"
                >
                  <div class="antigravity-quota-bucket-head">
                    <span class="antigravity-quota-bucket-name">{{
                      quotaBucketLabel(bucket)
                    }}</span>
                    <span
                      class="antigravity-quota-percent"
                      :data-tone="quotaBucketTone(bucket.remainingFraction)"
                      >{{ quotaPercent(bucket.remainingFraction) }}%</span
                    >
                  </div>
                  <div
                    class="antigravity-quota-track"
                    role="progressbar"
                    :aria-valuenow="quotaPercent(bucket.remainingFraction)"
                    aria-valuemin="0"
                    aria-valuemax="100"
                    :aria-label="`${group.name} - ${quotaBucketLabel(bucket)}`"
                  >
                    <div
                      class="antigravity-quota-fill"
                      :data-tone="quotaBucketTone(bucket.remainingFraction)"
                      :style="{
                        width: `${quotaPercent(bucket.remainingFraction)}%`
                      }"
                    />
                  </div>
                  <small
                    v-if="quotaBucketDetail(bucket)"
                    class="antigravity-quota-detail"
                    >{{ quotaBucketDetail(bucket) }}</small
                  >
                </div>
              </div>
            </div>
            <div
              v-if="usageData.groups.length === 0"
              class="settings-item antigravity-row"
            >
              <div class="settings-item-text">
                <small>{{ t("quotaEmpty") }}</small>
              </div>
            </div>
          </template>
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

      <AntigravityLoginDialog
        v-if="loginOpen"
        :isolated="isolatedLogin"
        @close="loginOpen = false"
      />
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

.account-heading {
  overflow-wrap: anywhere;
}
.account-badge {
  margin-inline-start: 6px;
  padding: 2px 6px;
  color: var(--success);
  background: var(--surface-muted);
  border-radius: 5px;
  font-size: 0.82rem;
}
.account-remove {
  color: var(--danger);
}
.account-token {
  flex: 1 1 320px;
  display: flex;
  flex-direction: column;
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

.antigravity-account-email {
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  user-select: text;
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

.antigravity-quota-group {
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  cursor: default;
}

.antigravity-quota-group-header {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.antigravity-quota-group-header strong {
  color: var(--text-primary);
  font-size: 0.964286rem;
  font-weight: 590;
}

.antigravity-quota-group-header small {
  color: var(--text-secondary);
  font-size: 0.857143rem;
  line-height: 1.45;
}

.antigravity-quota-buckets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.antigravity-quota-bucket {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 13px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-muted);
}

.antigravity-quota-bucket-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.antigravity-quota-bucket-name {
  color: var(--text-primary);
  font-size: 0.892857rem;
  font-weight: 550;
}

.antigravity-quota-percent {
  font-size: 0.928571rem;
  font-weight: 620;
  font-variant-numeric: tabular-nums;
}

.antigravity-quota-percent[data-tone="success"] {
  color: var(--success);
}

.antigravity-quota-percent[data-tone="warning"] {
  color: var(--warning);
}

.antigravity-quota-percent[data-tone="danger"] {
  color: var(--danger);
}

.antigravity-quota-track {
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--surface-selected);
}

.antigravity-quota-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
  transition: width 160ms ease;
}

.antigravity-quota-fill[data-tone="success"] {
  background: var(--success);
}

.antigravity-quota-fill[data-tone="warning"] {
  background: var(--warning);
}

.antigravity-quota-fill[data-tone="danger"] {
  background: var(--danger);
}

.antigravity-quota-detail {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  line-height: 1.4;
}
</style>

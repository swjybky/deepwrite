<script setup lang="ts">
import type {
  AntigravityLoginStartResult,
  AntigravitySetupState
} from "@deepwrite/contracts";
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch
} from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { antigravityErrorText } from "../composables/antigravityLabels";
import { useDialogKeyboard } from "../composables/useDialogKeyboard";
import { getErrorPayload } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import { antigravityLoginT as t } from "./antigravityLoginLabels";
import { antigravitySettingsT } from "./antigravitySettingsLabels";

const props = defineProps<{ isolated?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const api = deepwriteApi()?.antigravity;
const titleId = useId();
const panel = ref<HTMLElement | null>(null);
const input = ref<HTMLInputElement>();
const code = ref("");
const phase = ref<"starting" | "waiting" | "verifying" | "failed">("starting");
const link = shallowRef<AntigravityLoginStartResult>();
const slow = ref(false);
const submitting = ref(false);
const failure = ref("");
let starting = false;
let closed = false;
let loginId: string | undefined;
let cancelledId: string | undefined;
let unsubscribe: (() => void) | undefined;
let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
let previousFocus: HTMLElement | undefined;

function stopWatching() {
  if (cleanupTimer !== undefined) {
    clearTimeout(cleanupTimer);
    cleanupTimer = undefined;
  }
  unsubscribe?.();
  unsubscribe = undefined;
}

function cancelOwnedAttempt() {
  if (loginId) {
    stopWatching();
    if (api && cancelledId !== loginId) {
      cancelledId = loginId;
      void api.login.cancel({ loginId }).catch(() => undefined);
    }
  } else if (!starting) stopWatching();
}

function clearCode() {
  code.value = "";
  if (input.value) input.value.value = "";
}

function discardInput() {
  clearCode();
  link.value = undefined;
}

function close() {
  if (closed) return;
  closed = true;
  discardInput();
  cancelOwnedAttempt();
  emit("close");
}

function fail(message: string) {
  discardInput();
  failure.value = message;
  phase.value = "failed";
}

function onSetupChanged(state: AntigravitySetupState) {
  const login = state.login;
  if (!loginId && starting && login?.phase === "starting") loginId = login.id;
  if (closed) {
    cancelOwnedAttempt();
    return;
  }
  if (!loginId) return;
  if (login?.id === loginId) {
    if (login.phase === "failed") fail(t(login.error));
    else {
      phase.value = login.phase;
      slow.value = login.phase === "starting" && login.notice === "network";
      if (phase.value === "verifying") discardInput();
    }
  } else if (
    state.enabled &&
    !state.loginActive &&
    !login &&
    phase.value === "verifying" &&
    state.account.state === "signed_in"
  ) {
    closed = true;
    discardInput();
    stopWatching();
    uiMessage.success(t("signedIn"));
    emit("close");
  }
}

function loginError(cause: unknown) {
  switch (getErrorPayload(cause)?.code) {
    case "antigravity.login_subscription_required":
      return t("subscription_required");
    case "antigravity.login_access_denied":
      return t("access_denied");
    case "antigravity.login_network":
      return t("network");
    case "antigravity.login_timeout":
      return t("timeout");
    case "antigravity.login_busy":
    case "antigravity.busy":
    case "antigravity.disabled":
    case "antigravity.executable_unavailable":
      return antigravityErrorText(cause);
    default:
      return t("failed");
  }
}

async function start() {
  if (!api || starting || closed) return;
  loginId = undefined;
  discardInput();
  phase.value = "starting";
  failure.value = "";
  slow.value = false;
  starting = true;
  try {
    const result = await api.login.start(
      props.isolated ? { isolated: true } : undefined
    );
    loginId = result.loginId;
    if (closed) cancelOwnedAttempt();
    else if (phase.value === "starting" || phase.value === "waiting") {
      link.value = result;
      phase.value = "waiting";
    }
  } catch (cause) {
    if (!closed && !failure.value) fail(loginError(cause));
  } finally {
    starting = false;
    if (closed) stopWatching();
  }
}

function updateCode(event: Event) {
  code.value = (event.target as HTMLInputElement).value;
}

function submit() {
  if (
    !api ||
    !loginId ||
    phase.value !== "waiting" ||
    !link.value?.needsCode ||
    submitting.value ||
    !code.value.trim()
  )
    return;
  const id = loginId;
  submitting.value = true;
  const submitted = api.login.submit({ loginId: id, code: code.value.trim() });
  clearCode();
  void submitted
    .catch((cause: unknown) => {
      if (closed || loginId !== id || phase.value !== "waiting") return;
      if (getErrorPayload(cause)?.code === "antigravity.login_invalid_code") {
        uiMessage.warning(t("invalidCode"));
        input.value?.focus();
      } else fail(loginError(cause));
    })
    .finally(() => {
      submitting.value = false;
    });
}

async function copyLink() {
  if (!link.value) return;
  try {
    await navigator.clipboard.writeText(link.value.url);
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}

useDialogKeyboard(panel, { isOpen: () => !closed, close });
watch(
  phase,
  (current) => {
    if (current === "verifying" || current === "failed") {
      panel.value?.focus({ preventScroll: true });
    }
  },
  { flush: "post" }
);

onMounted(() => {
  if (document.activeElement instanceof HTMLElement)
    previousFocus = document.activeElement;
  panel.value?.focus({ preventScroll: true });
  unsubscribe = api?.onSetupChanged(onSetupChanged);
  void start();
});

onBeforeUnmount(() => {
  discardInput();
  if (!closed) {
    closed = true;
    cancelOwnedAttempt();
  }
  if (!starting || loginId) {
    stopWatching();
  } else if (unsubscribe && cleanupTimer === undefined) {
    cleanupTimer = setTimeout(stopWatching, 60_000);
  }
  void nextTick(() => previousFocus?.focus({ preventScroll: true }));
});
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="close()">
      <section
        ref="panel"
        class="workspace-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
      >
        <header>
          <h2 :id="titleId">{{ antigravitySettingsT("login") }}</h2>
        </header>
        <div class="dialog-content">
          <p class="dialog-description">
            {{
              props.isolated
                ? antigravitySettingsT("addHint")
                : t("sharedAccount")
            }}
          </p>
          <p
            v-if="phase === 'starting' || phase === 'verifying'"
            class="dialog-description"
            role="status"
          >
            {{
              t(
                phase === "starting"
                  ? slow
                    ? "slow"
                    : "starting"
                  : "verifying"
              )
            }}
          </p>
          <template v-else-if="phase === 'waiting' && link">
            <div class="antigravity-login-links">
              <button
                type="button"
                class="dialog-secondary-button"
                @click="copyLink"
              >
                {{ t("copy") }}
              </button>
              <a
                class="dialog-primary-button"
                :href="link.url"
                target="_blank"
                rel="noopener noreferrer"
                tabindex="0"
                >{{ t("open") }}</a
              >
            </div>
            <div
              v-if="link.needsCode"
              class="model-form-grid antigravity-login-code"
            >
              <label class="is-wide">
                <span class="model-field-label">{{ t("pasteCode") }}</span>
                <input
                  ref="input"
                  type="password"
                  autocomplete="off"
                  :maxlength="8192"
                  :value="code"
                  @input="updateCode"
                  @keydown.enter.stop.prevent="submit"
                />
              </label>
            </div>
            <p v-else class="dialog-note" role="status">{{ t("waiting") }}</p>
          </template>
          <p v-else-if="phase === 'failed'" class="dialog-note" role="alert">
            {{ failure }}
          </p>
        </div>
        <div class="dialog-actions antigravity-login-actions">
          <button
            type="button"
            class="dialog-secondary-button"
            @click="close()"
          >
            {{ antigravitySettingsT("cancel") }}
          </button>
          <button
            v-if="phase === 'failed'"
            type="button"
            class="dialog-primary-button"
            @click="start"
          >
            {{ t("restart") }}
          </button>
          <button
            v-else-if="phase === 'waiting' && link?.needsCode"
            type="button"
            class="dialog-primary-button"
            :disabled="submitting || !code.trim()"
            @click="submit"
          >
            {{ t(submitting ? "verifying" : "verify") }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.antigravity-login-links {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.antigravity-login-links a {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}

.antigravity-login-code {
  margin-top: 12px;
}

.antigravity-login-actions {
  padding: 12px 22px 18px;
  border-top: 1px solid var(--theme-line-soft);
}
</style>

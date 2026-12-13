<script setup lang="ts">
import type { ExternalControlOverview } from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import { createScopedTranslator } from "../../i18n";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";

const t = createScopedTranslator("extras.externalControl");

const props = defineProps<{
  http: ExternalControlOverview["http"];
  rotating: boolean;
}>();
const emit = defineEmits<{ rotate: [] }>();

const revealed = ref(false);

// A new token is shown hidden again, like the first one.
watch(
  () => props.http?.token,
  () => (revealed.value = false)
);

// Enough of the token to tell two apart, never enough to use.
const shownToken = computed(() => {
  const token = props.http?.token ?? "";
  return revealed.value
    ? token
    : `${token.slice(0, 4)}${"•".repeat(16)}${token.slice(-4)}`;
});

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}

async function rotate(): Promise<void> {
  if (
    await uiConfirm({
      message: t("httpRotateConfirm"),
      confirmLabel: t("httpRotate"),
      danger: true
    })
  )
    emit("rotate");
}
</script>

<template>
  <div class="settings-card http-mcp" :class="{ 'is-off': !http }">
    <div class="http-mcp-head">
      <span class="http-mcp-icon" aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="none">
          <path
            d="M8.2 11.8a3 3 0 0 0 4.24 0l2.83-2.83a3 3 0 0 0-4.24-4.24l-.7.7"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
          <path
            d="M11.8 8.2a3 3 0 0 0-4.24 0l-2.83 2.83a3 3 0 0 0 4.24 4.24l.7-.7"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </span>
      <span class="http-mcp-heading">
        <strong>{{ t("httpName") }}</strong>
        <small>{{ t("httpDescription") }}</small>
      </span>
      <span
        class="http-mcp-status"
        :class="{ 'is-online': http }"
        role="status"
        >{{ http ? t("httpOnline") : t("httpOffline") }}</span
      >
    </div>

    <p v-if="!http" class="http-mcp-off">{{ t("httpOffHint") }}</p>

    <template v-else>
      <dl class="http-mcp-fields">
        <div class="http-mcp-field">
          <dt>{{ t("httpUrl") }}</dt>
          <dd>
            <code class="http-mcp-value" data-testid="http-mcp-url">{{
              http.url
            }}</code>
            <button
              class="external-control-button"
              type="button"
              @click="copy(http.url)"
            >
              {{ t("copy") }}
            </button>
          </dd>
        </div>
        <div v-for="url in http.lanUrls" :key="url" class="http-mcp-field">
          <dt>{{ t("httpLan") }}</dt>
          <dd>
            <code class="http-mcp-value">{{ url }}</code>
            <button
              class="external-control-button"
              type="button"
              @click="copy(url)"
            >
              {{ t("copy") }}
            </button>
          </dd>
        </div>
        <div v-if="!http.lanUrls.length" class="http-mcp-field">
          <dt>{{ t("httpLan") }}</dt>
          <dd class="http-mcp-empty">{{ t("httpLanNone") }}</dd>
        </div>
        <div class="http-mcp-field">
          <dt>{{ t("httpToken") }}</dt>
          <dd>
            <code class="http-mcp-value" :class="{ 'is-masked': !revealed }">{{
              shownToken
            }}</code>
            <button
              class="external-control-button"
              type="button"
              :aria-pressed="revealed"
              @click="revealed = !revealed"
            >
              {{ revealed ? t("httpHideToken") : t("httpShowToken") }}
            </button>
            <button
              class="external-control-button"
              type="button"
              @click="copy(http.token)"
            >
              {{ t("copy") }}
            </button>
          </dd>
        </div>
      </dl>

      <div class="http-mcp-foot">
        <p class="http-mcp-note">{{ t("httpSafety") }}</p>
        <button
          class="external-control-button http-mcp-danger"
          type="button"
          :disabled="rotating"
          @click="rotate"
        >
          {{ t("httpRotate") }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped src="../../components/settings-page.css"></style>
<style scoped src="./external-control-settings.css"></style>
<style scoped src="./external-control-http.css"></style>

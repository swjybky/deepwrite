<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import AppIcon from "../../../components/AppIcon.vue";
import MarketplaceBindEmail from "../../../components/MarketplaceBindEmail.vue";
import { shellT as t } from "./shellLabels";
import type { PlazaAccount } from "./usePlazaAccount";

defineProps<{ account: PlazaAccount }>();
const emit = defineEmits<{ signOut: [] }>();

const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const open = ref(false);

function closeOutside(event: PointerEvent): void {
  if (!root.value?.contains(event.target as Node)) open.value = false;
}
function closeByKey(): void {
  if (!open.value) return;
  open.value = false;
  trigger.value?.focus();
}
function signOut(): void {
  open.value = false;
  emit("signOut");
}

onMounted(() => document.addEventListener("pointerdown", closeOutside));
onBeforeUnmount(() =>
  document.removeEventListener("pointerdown", closeOutside)
);
</script>

<template>
  <button
    v-if="!account.signedIn"
    class="plaza-account-trigger"
    type="button"
    @click="account.requireLogin(() => {})"
  >
    {{ t("signIn") }}
  </button>
  <div v-else ref="root" class="plaza-account" @keydown.esc="closeByKey">
    <button
      ref="trigger"
      class="plaza-account-trigger"
      type="button"
      :aria-expanded="open"
      :aria-label="
        t('account', { name: account.session?.user?.displayName ?? '' })
      "
      @click="open = !open"
    >
      <span>{{ account.session?.user?.displayName }}</span>
      <AppIcon class="chevron" name="chevron" :size="11" />
    </button>
    <!-- Hidden rather than removed: the email dialog belongs to this menu. -->
    <div v-show="open" class="plaza-account-menu">
      <MarketplaceBindEmail
        v-if="account.session"
        :key="account.userId"
        :session="account.session"
        @updated="account.apply"
      />
      <button type="button" @click="signOut">{{ t("signOut") }}</button>
    </div>
  </div>
</template>

<style scoped>
.plaza-account {
  position: relative;
}
.plaza-account-trigger {
  display: flex;
  align-items: center;
  gap: 5px;
  max-width: 220px;
  min-height: 32px;
  border: 0;
  border-radius: 8px;
  padding: 4px 8px;
  color: var(--text-secondary);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.plaza-account-trigger > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plaza-account-trigger:hover,
.plaza-account-trigger[aria-expanded="true"] {
  color: var(--text-primary);
  background: var(--surface-hover);
}
.plaza-account-trigger:focus-visible,
.plaza-account-menu button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.chevron {
  flex: none;
  transform: rotate(90deg);
}
.plaza-account-menu {
  position: absolute;
  z-index: 30;
  top: calc(100% + 4px);
  right: 0;
  display: grid;
  min-width: 160px;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  padding: 5px;
  background: var(--surface-raised);
  box-shadow: 0 10px 32px var(--shadow-color);
}
.plaza-account-menu > button,
.plaza-account-menu :deep(.bind-entry > button),
.plaza-account-menu :deep(.verified) {
  width: 100%;
  min-height: 34px;
  border: 0;
  border-radius: 7px;
  padding: 6px 10px;
  color: var(--text-primary);
  background: transparent;
  font: inherit;
  text-align: left;
  white-space: nowrap;
}
.plaza-account-menu > button,
.plaza-account-menu :deep(.bind-entry > button) {
  cursor: pointer;
}
.plaza-account-menu > button:hover,
.plaza-account-menu :deep(.bind-entry > button:hover) {
  background: var(--surface-hover);
}
.plaza-account-menu :deep(.verified) {
  color: var(--text-tertiary);
}
</style>

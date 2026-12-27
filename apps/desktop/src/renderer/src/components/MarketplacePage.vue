<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import type {
  AgentTeamCatalogSnapshot,
  CatalogSnapshot,
  MarketplaceSession
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import PlazaAccountMenu from "../extras/plaza/shell/PlazaAccountMenu.vue";
import PlazaZone from "../extras/plaza/shell/PlazaZone.vue";
import PublishZone from "../extras/plaza/shell/PublishZone.vue";
import { PLAZA_KINDS, type PlazaKind } from "../extras/plaza/shell/plazaKinds";
import { shellT as t } from "../extras/plaza/shell/shellLabels";
import { usePlazaAccount } from "../extras/plaza/shell/usePlazaAccount";
import { useDwPresetEnabled } from "./useDwPresetEnabled";

const props = defineProps<{
  initialTab: "skills" | "teams";
  catalogSnapshot: CatalogSnapshot | null;
  catalog: AgentTeamCatalogSnapshot | null;
  initialSession: MarketplaceSession | null;
}>();
const emit = defineEmits<{
  refreshCatalog: [];
  sessionChange: [session: MarketplaceSession];
  catalogChange: [catalog: AgentTeamCatalogSnapshot];
}>();

const ZONES = ["plaza", "publish"] as const;
type Zone = (typeof ZONES)[number];

const available = Boolean(deepwriteApi()?.plaza);
const account = usePlazaAccount({
  api: () => deepwriteApi(),
  initialSession: props.initialSession,
  onSessionChange: (session) => emit("sessionChange", session)
});
watch(() => props.initialSession, account.follow);
const restoring = ref(true);
onMounted(async () => {
  await account.restore();
  restoring.value = false;
});

const dwPresetEnabled = useDwPresetEnabled();
const kinds = computed(() =>
  PLAZA_KINDS.filter((kind) => kind !== "presets" || dwPresetEnabled.value)
);

const zone = ref<Zone>("plaza");
/** Kept mounted once opened, so a draft survives a look at the plaza. */
const publishOpened = ref(false);
/** Every zone needs an account. A draft stays mounted if the sign-in expires. */
const shownZone = computed<Zone>(() =>
  account.signedIn ? zone.value : "plaza"
);
const publishZone = ref<InstanceType<typeof PublishZone>>();
function openZone(next: Zone, kind?: PlazaKind): void {
  if (next === "plaza") {
    zone.value = next;
    return;
  }
  account.requireLogin(async () => {
    publishOpened.value = true;
    if (kind) {
      await nextTick();
      if (!(await publishZone.value?.create(kind))) return;
    }
    zone.value = next;
  });
}
function moveZone(event: KeyboardEvent): void {
  const next = (
    {
      ArrowLeft: "plaza",
      Home: "plaza",
      ArrowRight: "publish",
      End: "publish"
    } as Partial<Record<string, Zone>>
  )[event.key];
  if (!next) return;
  event.preventDefault();
  openZone(next);
  document.getElementById(`marketplace-tab-${shownZone.value}`)?.focus();
}
async function signOut(): Promise<void> {
  if (!(await account.logout())) return;
  zone.value = "plaza";
  publishOpened.value = false;
}
</script>

<template>
  <section class="combined-marketplace">
    <header class="zone-bar">
      <div role="tablist" :aria-label="t('zones')" @keydown="moveZone">
        <button
          v-for="item in ZONES"
          :id="`marketplace-tab-${item}`"
          :key="item"
          type="button"
          role="tab"
          :aria-selected="shownZone === item"
          :aria-controls="`marketplace-panel-${item}`"
          :tabindex="shownZone === item ? 0 : -1"
          @click="openZone(item)"
        >
          {{ t(item) }}
        </button>
      </div>
      <PlazaAccountMenu
        v-if="available"
        :account="account"
        @sign-out="signOut"
      />
    </header>
    <p v-if="account.session?.insecureTransport" class="insecure" role="note">
      {{ t("insecure") }}
    </p>
    <p v-if="!available" class="unavailable">{{ t("unavailable") }}</p>
    <template v-else>
      <div
        v-show="shownZone === 'plaza'"
        id="marketplace-panel-plaza"
        class="zone-panel"
        role="tabpanel"
        aria-labelledby="marketplace-tab-plaza"
        data-plaza-scroll
      >
        <PlazaZone
          v-if="account.signedIn"
          :active="shownZone === 'plaza'"
          :account="account"
          :kinds="kinds"
          :initial-kind="initialTab"
          :catalog-snapshot="catalogSnapshot"
          :catalog="catalog"
          @publish="openZone('publish', $event)"
          @refresh-catalog="emit('refreshCatalog')"
          @catalog-change="emit('catalogChange', $event)"
        />
        <p v-else-if="restoring" class="sign-in-gate" role="status">
          {{ t("loading") }}
        </p>
        <div v-else class="sign-in-gate">
          <h1>{{ t("signInRequired") }}</h1>
          <p>{{ t("signInDescription") }}</p>
          <button type="button" @click="account.requireLogin(() => {})">
            {{ t("signIn") }}
          </button>
        </div>
      </div>
      <div
        v-if="publishOpened"
        v-show="shownZone === 'publish'"
        id="marketplace-panel-publish"
        class="zone-panel"
        role="tabpanel"
        aria-labelledby="marketplace-tab-publish"
        data-plaza-scroll
      >
        <PublishZone
          ref="publishZone"
          :active="shownZone === 'publish'"
          :account="account"
          :kinds="kinds"
          :catalog-snapshot="catalogSnapshot"
          :catalog="catalog"
          @refresh-catalog="emit('refreshCatalog')"
          @catalog-change="emit('catalogChange', $event)"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.combined-marketplace {
  --plaza-inset: clamp(22px, 4vw, 54px);
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  color: var(--text-primary);
  background: var(--surface-main);
}
.zone-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin: 12px var(--plaza-inset) 0;
  border-bottom: 1px solid var(--theme-line-soft);
}
.zone-bar [role="tablist"] {
  display: flex;
  gap: 28px;
}
.zone-bar [role="tab"] {
  position: relative;
  min-height: 40px;
  border: 0;
  padding: 10px 2px 12px;
  color: var(--text-secondary);
  background: transparent;
  font: inherit;
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
}
.zone-bar [role="tab"]:hover,
.zone-bar [role="tab"][aria-selected="true"] {
  color: var(--text-primary);
}
.zone-bar [role="tab"][aria-selected="true"]::after {
  position: absolute;
  right: 0;
  bottom: -1px;
  left: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--accent);
  content: "";
}
.zone-bar [role="tab"]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
  border-radius: 2px;
}
.insecure {
  flex-shrink: 0;
  margin: 12px var(--plaza-inset) 0;
  color: var(--danger);
  font-size: 12px;
}
.unavailable {
  margin: auto;
  color: var(--text-secondary);
}
.sign-in-gate {
  display: grid;
  justify-items: center;
  gap: 10px;
  margin: 0;
  padding: 96px 16px;
  color: var(--text-secondary);
  text-align: center;
}
.sign-in-gate h1,
.sign-in-gate div > p {
  margin: 0;
}
.sign-in-gate h1 {
  color: var(--text-primary);
  font-size: 18px;
  font-weight: 600;
}
.sign-in-gate button {
  min-height: 34px;
  margin-top: 6px;
  border: 0;
  border-radius: 8px;
  padding: 6px 22px;
  color: var(--accent-contrast);
  background: var(--accent);
  font: inherit;
  cursor: pointer;
}
.sign-in-gate button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.zone-panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 24px var(--plaza-inset) 48px;
}
@media (max-width: 820px) {
  .combined-marketplace {
    --plaza-inset: 16px;
  }
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  SiteOfficialQuota,
  SiteToolService,
  SiteToolUsage
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { siteToolsT as t, useSiteTools } from "../composables/useSiteTools";
import {
  applyVoiceTtsSettings,
  toVoiceTtsSettingsInput
} from "../composables/useVoiceTtsState";
import { useWebSearchStatusStore } from "../stores/webSearchStatus";
import { uiMessage } from "../ui-feedback";
import { locale } from "../i18n";
import AppIcon from "./AppIcon.vue";

const props = defineProps<{
  configured: boolean;
  quota: SiteOfficialQuota | null;
  busy: boolean;
}>();
const emit = defineEmits<{ settings: [service: SiteToolService] }>();
const { catalog, siteToolPrice, blockedReason, confirmSiteTool } =
  useSiteTools();
const webStatus = useWebSearchStatusStore();
const services = [
  { id: "asr", icon: "mic" },
  { id: "tts", icon: "volume" },
  { id: "web", icon: "globe" }
] as const;
const active = ref<Partial<Record<SiteToolService, string>>>({});
const webEnabled = ref(false);
const saving = ref(false);
const usage = ref<SiteToolUsage | null>(null);
const loading = ref(false);
const loaded = ref(false);

async function loadSettings() {
  const api = deepwriteApi();
  if (!api) return;
  try {
    const [asr, tts, web] = await Promise.all([
      api.voice.getSettings(),
      api.voice.tts.getSettings(),
      api.webSearch.getSettings()
    ]);
    active.value = {
      ...(asr.activeProfileId === "official-site"
        ? { asr: asr.sitePriceVersion ?? "" }
        : {}),
      ...(tts.activeProfileId === "official-site"
        ? { tts: tts.sitePriceVersion ?? "" }
        : {}),
      ...(web.activeProviderId === "official-site"
        ? { web: web.sitePriceVersion ?? "" }
        : {})
    };
    webEnabled.value = web.enabled;
    loaded.value = true;
  } catch {
    uiMessage.warning(t("failed"));
  }
}
void loadSettings();

watch(
  [() => props.configured, () => props.quota, () => props.busy],
  async (_, __, onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    usage.value = null;
    loading.value = false;
    const api = deepwriteApi();
    if (!api || !props.configured || !props.quota || props.busy) return;
    loading.value = true;
    try {
      const ledger = await api.models.querySiteToolUsage();
      if (current) usage.value = ledger;
    } catch {
      if (current) usage.value = null;
    } finally {
      if (current) loading.value = false;
    }
  },
  { immediate: true }
);

const rows = computed(() =>
  services.map(({ id, icon }) => {
    const selected = active.value[id] !== undefined;
    const reason = props.configured
      ? blockedReason(id, props.quota)
      : t("missing");
    const review = selected && active.value[id] !== catalog.value?.version;
    return { id, icon, selected, reason, review, price: siteToolPrice(id) };
  })
);

async function select(id: SiteToolService) {
  const api = deepwriteApi();
  if (!api || saving.value || props.busy) return;
  saving.value = true;
  try {
    const revision = props.quota?.targetRevision;
    const sitePriceVersion = await confirmSiteTool(id);
    if (
      !sitePriceVersion ||
      props.busy ||
      revision !== props.quota?.targetRevision
    )
      return;
    if (id === "web") {
      const { enabled, perRunCallLimit, profiles } =
        await api.webSearch.getSettings();
      const site = profiles.find(
        (profile) => profile.providerId === "official-site"
      )!;
      const next = await api.webSearch.saveSettings({
        enabled,
        perRunCallLimit,
        activeProviderId: "official-site",
        sitePriceVersion,
        profiles: [{ providerId: "official-site", maxResults: site.maxResults }]
      });
      webStatus.apply(next);
    } else if (id === "tts") {
      const previous = toVoiceTtsSettingsInput(
        await api.voice.tts.getSettings()
      );
      applyVoiceTtsSettings(
        await api.voice.tts.saveSettings({
          ...previous,
          activeProfileId: "official-site",
          sitePriceVersion
        })
      );
    } else {
      const previous = await api.voice.getSettings();
      await api.voice.saveSettings({
        ...previous,
        activeProfileId: "official-site",
        sitePriceVersion,
        profiles: previous.profiles.map(({ id, baseUrl, model }) => ({
          id,
          baseUrl,
          model
        }))
      });
    }
    await loadSettings();
  } catch {
    uiMessage.error(t("failed"));
  } finally {
    saving.value = false;
  }
}

const receipts = computed(() => {
  const grouped = new Map<
    string,
    SiteToolUsage["items"][number] & { ids: string[]; segments: number }
  >();
  for (const item of usage.value?.items ?? []) {
    const key =
      item.meter === "tts" && item.groupId
        ? `tts:${item.groupId}`
        : item.requestId;
    const previous = grouped.get(key);
    if (previous) {
      previous.ids.push(item.requestId);
      if (!previous.groupTotal) {
        previous.segments++;
        previous.quantity += item.quantity;
        previous.costMicros += item.costMicros;
      }
    } else
      grouped.set(key, {
        ...item,
        segments: 1,
        ...item.groupTotal,
        ids: [item.requestId]
      });
  }
  return [...grouped.values()].slice(0, 10);
});
function quantity(item: SiteToolUsage["items"][number]) {
  if (!item.quantity)
    return t(
      item.reason === "empty"
        ? "empty"
        : item.status === "cancelled"
          ? "cancelled"
          : "unmetered"
    );
  return t(
    item.meter === "asr" ? "seconds" : item.meter === "tts" ? "chars" : "times",
    { n: item.quantity.toLocaleString(locale.value) }
  );
}
function timestamp(value: string) {
  return new Date(value).toLocaleString(locale.value, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}
</script>

<template>
  <div
    id="official-site-panel-tools"
    role="tabpanel"
    aria-labelledby="official-site-tab-tools"
    class="site-official-tab-panel"
  >
    <section class="tool-card">
      <header>
        <h3>{{ t("heading") }}</h3>
        <span>{{ t("pricing") }}</span>
      </header>
      <article v-for="row in rows" :key="row.id" class="tool-service">
        <span class="tool-icon"><AppIcon :name="row.icon" :size="18" /></span>
        <div class="tool-info">
          <strong>{{ t(row.id) }}</strong>
          <span
            v-if="row.selected && !row.review && !row.reason"
            class="tool-status"
            >{{
              row.id === "web" && !webEnabled ? t("disabled") : t("using")
            }}</span
          >
          <small>{{ row.price }}</small>
        </div>
        <div class="tool-action">
          <span v-if="row.reason">{{ row.reason }}</span>
          <button
            v-if="row.selected && (row.reason || !row.review)"
            type="button"
            @click="emit('settings', row.id)"
          >
            {{ t("settings") }}
          </button>
          <button
            v-else-if="!row.reason"
            type="button"
            :disabled="busy || saving || !loaded"
            @click="select(row.id)"
          >
            {{ row.review ? t("review") : t("use") }}
          </button>
        </div>
      </article>
    </section>
    <section class="tool-card">
      <header>
        <h3>{{ t("recent") }}</h3>
      </header>
      <p v-if="!configured">{{ t("missing") }}</p>
      <p v-else-if="loading || busy">{{ t("pending") }}</p>
      <p v-else-if="!usage">{{ t("failedUsage") }}</p>
      <p v-else-if="!receipts.length">{{ t("noUsage") }}</p>
      <details v-for="item in receipts" :key="item.requestId">
        <summary>
          <time :datetime="item.createdAt">{{
            timestamp(item.createdAt)
          }}</time>
          <strong>{{ t(item.meter) }}</strong>
          <span
            >{{ quantity(item)
            }}<template v-if="item.segments > 1">
              · {{ t("segments", { n: item.segments }) }}</template
            ></span
          >
          <b>¥{{ (item.costMicros / 1_000_000).toFixed(6) }}</b>
        </summary>
        <div class="tool-requests">
          {{
            item.ids.length < item.segments
              ? t("recentRequests", { n: item.ids.length })
              : t("request")
          }}
          <code v-for="id in item.ids" :key="id">{{ id }}</code>
        </div>
      </details>
    </section>
  </div>
</template>

<style scoped>
.tool-card {
  border: 1px solid var(--theme-line);
  border-radius: 13px;
  background: var(--surface-raised);
  color: var(--text-secondary);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  container-type: inline-size;
}
header,
.tool-service,
.tool-action,
.tool-info {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
header,
.tool-service,
summary,
.tool-requests {
  padding: 14px 17px;
}
header {
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-tertiary);
}
h3,
strong,
b {
  color: var(--text-primary);
  font-weight: 600;
}
h3 {
  margin: 0;
  font-size: 15px;
}
.tool-service,
details,
p {
  border-top: 1px solid var(--theme-line-soft);
}
.tool-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.tool-info {
  flex: 1;
  gap: 4px 8px;
  min-width: 125px;
  font-size: 14px;
}
.tool-status {
  font-size: 12px;
  color: var(--accent);
}
small {
  width: 100%;
  font-size: 12px;
}
.tool-action {
  font-size: 12px;
  justify-content: flex-end;
}
button {
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  padding: 7px 12px;
  font: inherit;
  color: var(--text-primary);
  background: var(--surface-main);
  cursor: pointer;
}
button:hover {
  color: var(--accent);
  border-color: var(--accent);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
p {
  margin: 0;
  text-align: center;
  padding: 24px;
  color: var(--text-tertiary);
}
summary {
  display: grid;
  grid-template-columns: 1fr 1fr 1.6fr auto;
  gap: 8px;
  align-items: center;
  cursor: pointer;
}
summary:hover {
  background: var(--surface-muted);
}
b {
  text-align: right;
}
.tool-requests {
  display: grid;
  gap: 6px;
  padding-top: 2px;
  overflow-wrap: anywhere;
  font-size: 12px;
  user-select: text;
}
@container (max-width: 500px) {
  summary {
    grid-template-columns: 1fr auto;
  }
  .tool-action {
    margin-left: auto;
  }
}
</style>

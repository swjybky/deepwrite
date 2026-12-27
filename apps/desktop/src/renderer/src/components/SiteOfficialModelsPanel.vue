<script setup lang="ts">
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator, locale } from "../i18n";
import { computed, onScopeDispose, ref, watch } from "vue";
import {
  type ModelConfig,
  type ModelConfigInput,
  type ModelSettings,
  type OfficialAgentHost,
  type SiteOfficialQuota,
  type SiteToolService
} from "@deepwrite/contracts";
import { isDeepWriteSiteOfficialModel } from "@deepwrite/contracts/renderer";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";
import ModelTestStatusNote from "./ModelTestStatusNote.vue";
import ModelTokenPrices from "./ModelTokenPrices.vue";
import SiteOfficialAgentProjectsDialog from "./SiteOfficialAgentProjectsDialog.vue";
import SiteOfficialAgentTab from "./SiteOfficialAgentTab.vue";
import SiteOfficialAgentTransferDialog from "./SiteOfficialAgentTransferDialog.vue";
import SiteOfficialMcpTab from "./SiteOfficialMcpTab.vue";
import SiteOfficialQuotaMergeDialog from "./SiteOfficialQuotaMergeDialog.vue";
import SiteOfficialTokenCard from "./SiteOfficialTokenCard.vue";
import SiteOfficialToolsTab from "./SiteOfficialToolsTab.vue";
import { siteToolsT, useSiteTools } from "../composables/useSiteTools";
import { useSettingsStore } from "../stores/settingsStore";
import {
  beginSiteOfficialQuotaRequest,
  siteKeyRevision,
  siteToolActivity
} from "../composables/siteOfficialQuotaRequests";
import { useWebSearchStatusStore } from "../stores/webSearchStatus";
import { useVoiceTtsState } from "../composables/useVoiceTtsState";
import { useOfficialAgentSetup } from "../composables/useOfficialAgentSetup";
import { officialAgentPanelT } from "../composables/officialAgentPanelLabels";
import { useSiteOfficialQuotaMerge } from "../composables/useSiteOfficialQuotaMerge";
import { toModelInput } from "./modelSettingsDraft";
import {
  isModelTestActiveStatus,
  modelTestConfigSignature,
  type ModelTestStateEntry
} from "../utils/modelTestState";
import { formatUsdAmount } from "../utils/officialAgentMoney";

const t = createScopedTranslator("components.siteOfficialModelsPanel");
const modelT = createScopedTranslator("workspace.conversationModelOptions");

const props = withDefaults(
  defineProps<{
    settings: ModelSettings | null;
    saving: boolean;
    refreshing: boolean;
    quota: SiteOfficialQuota | null;
    testingModelId: string | null;
    modelTestStates?: Readonly<Record<string, ModelTestStateEntry>>;
    initialTab?: "models" | "agent" | "mcp";
  }>(),
  {
    modelTestStates: () => ({}),
    initialTab: "models"
  }
);

const emit = defineEmits<{
  toolSettings: [service: SiteToolService];
  saveToken: [apiKey: string];
  clearToken: [];
  refresh: [];
  setModelEnabled: [payload: { modelId: string; enabled: boolean }];
  test: [model: ModelConfigInput];
  cancelTest: [modelId: string];
}>();

const { catalog: toolCatalog, refreshCatalog } = useSiteTools();
const activeTab = ref<"models" | "tools" | "agent" | "mcp">(props.initialTab);
watch(
  () => props.initialTab,
  (next) => {
    activeTab.value = next;
  }
);

const settingsStore = useSettingsStore();
const quotaMerge = useSiteOfficialQuotaMerge({
  api: () => deepwriteApi(),
  settingsStore,
  notifications: uiMessage
});
const agentSetup = useOfficialAgentSetup(
  () => true,
  (key, params) =>
    officialAgentPanelT(
      key as Parameters<typeof officialAgentPanelT>[0],
      params
    )
);

const quotaMergeTrigger = ref<HTMLButtonElement | null>(null);
const transferOpen = ref(false);
const projectsDialogHost = ref<OfficialAgentHost | null>(null);

const {
  open: mergeOpen,
  sourceKey,
  pending: mergePending,
  disabledReason: mergeDisabledReason
} = quotaMerge;

const configuredModels = computed(
  () => props.settings?.models.filter(isDeepWriteSiteOfficialModel) ?? []
);
const tokenConfigured = computed(
  () =>
    configuredModels.value.some((model) => model.hasApiKey) ||
    Boolean(agentSetup.state.value?.hasSiteApiKey)
);
const enabledModelCount = computed(
  () => configuredModels.value.filter((model) => model.enabled !== false).length
);

const searchStatus = useWebSearchStatusStore();
const tts = useVoiceTtsState();
watch(siteKeyRevision, () => {
  if (searchStatus.settings?.activeProviderId === "official-site")
    void searchStatus.refresh();
  if (tts.settings.value.activeProfileId === "official-site") void tts.reload();
});

const combinedRefreshing = computed(
  () => props.refreshing || agentSetup.refreshing.value
);
const controlsBusy = computed(
  () =>
    props.saving ||
    combinedRefreshing.value ||
    mergeOpen.value ||
    mergePending.value ||
    agentSetup.transferring.value
);

// Re-entering the panel already queries the balance. While it stays open,
// batch background completions without reloading models or polling audio chunks.
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function refreshAfterTool() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const api = deepwriteApi();
    if (!api || !tokenConfigured.value || controlsBusy.value) return;
    const current = beginSiteOfficialQuotaRequest(settingsStore);
    const quota = await api.models.querySiteOfficialQuota().catch(() => null);
    if (quota && current() && !controlsBusy.value)
      settingsStore.siteOfficialQuota = quota;
  }, 500);
}
watch(siteToolActivity, refreshAfterTool);
const stopListening = deepwriteApi()?.events.subscribe((event) => {
  if (
    event.type === "tool.execution_completed" &&
    (event.payload.toolName === "web_search" ||
      event.payload.toolName === "web_fetch") &&
    searchStatus.settings?.activeProviderId === "official-site"
  )
    refreshAfterTool();
});
onScopeDispose(() => {
  stopListening?.();
  clearTimeout(refreshTimer);
});

const quotaUsedPercentage = computed(() => {
  if (!props.quota || props.quota.unlimited || !props.quota.total) return 0;
  return Math.min(
    100,
    Math.max(0, (props.quota.used / props.quota.total) * 100)
  );
});

const modelsTabBadge = computed(() => {
  if (!tokenConfigured.value || !props.quota) return "";
  if (props.quota.unlimited) return t("unlimitedQuota");
  return formatQuota(props.quota.remaining);
});

const agentTabBadge = computed(() => {
  const wallet = agentSetup.state.value?.wallet;
  const hostName = agentSetup.selectedHost.value?.name;
  const parts: string[] = [];
  if (wallet) {
    parts.push(
      formatUsdAmount(wallet.available, { minDecimals: 2, maxDecimals: 2 })
    );
  }
  if (hostName) {
    parts.push(hostName);
  }
  return parts.join(" · ");
});

const canOpenTransfer = computed(() => {
  if (!tokenConfigured.value) return false;
  const policy = agentSetup.state.value?.transferPolicy;
  if (!policy?.enabled) return false;
  if (props.quota?.unlimited || agentSetup.state.value?.modelQuota?.unlimited) {
    return false;
  }
  return true;
});

watch(activeTab, (tab) => {
  if (
    tab === "agent" &&
    tokenConfigured.value &&
    !agentSetup.state.value?.overviewFetchedAt &&
    !agentSetup.refreshing.value
  ) {
    void agentSetup.refresh({ silent: true });
  }
});

function handleRefreshAll(): void {
  void refreshCatalog();
  emit("refresh");
  if (tokenConfigured.value) {
    void agentSetup.refresh({ silent: activeTab.value !== "agent" });
  }
}

async function openTransferDialog(): Promise<void> {
  if (!agentSetup.state.value?.transferPolicy && tokenConfigured.value) {
    await agentSetup.refresh({ silent: true });
  }
  if (agentSetup.state.value?.transferPolicy) {
    transferOpen.value = true;
  }
}

async function handleTransferSubmit(amountCny: string): Promise<void> {
  const result = await agentSetup.transferQuota(amountCny);
  if (result) {
    transferOpen.value = false;
  }
}

function testModel(model: ModelConfig): void {
  emit("test", toModelInput(model));
}

function modelTestEntry(id: string): ModelTestStateEntry | undefined {
  return props.modelTestStates[id];
}

function isModelTesting(id: string): boolean {
  const entry = modelTestEntry(id);
  if (entry) return isModelTestActiveStatus(entry.status);
  return props.testingModelId === id;
}

function isModelCancelling(id: string): boolean {
  return modelTestEntry(id)?.status === "cancelling";
}

function toggleModel(model: ModelConfig): void {
  emit("setModelEnabled", {
    modelId: model.id,
    enabled: model.enabled === false
  });
}

function formatQuota(value: number | null | undefined): string {
  if (value === undefined || value === null) return "--";
  return new Intl.NumberFormat(locale.value, {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value);
}

function quotaSummary(): string {
  if (!props.quota) {
    return tokenConfigured.value
      ? t("quotaInformationIsUnavailableRefreshThePageUsingThe")
      : t("addAModelKeyToViewQuotaProgress");
  }
  if (props.quota.unlimited) return t("theCurrentKeyHasUnlimitedQuota");
  return t("valueOfQuotaUsed", {
    arg0: quotaUsedPercentage.value.toFixed(1)
  });
}
</script>

<template>
  <section class="site-models-panel" aria-labelledby="site-models-title">
    <header class="site-models-header">
      <div>
        <span class="site-models-kicker">
          <AppIcon name="model" :size="15" />
          {{ t("deepWriteOfficialSite") }}
        </span>
        <h2 id="site-models-title">
          {{ t("officialSiteModelsAndKey") }}
        </h2>
        <p>
          {{ t("connectToTheDeepWriteApiGatewayUsingAModelKey") }}
        </p>
      </div>
      <div class="site-models-header-actions">
        <a
          class="site-shop-button"
          href="https://wzyp.cn/shop/1JTX3G85"
          target="_blank"
          rel="noopener noreferrer"
          :title="t('openSiteStoreInBrowser')"
        >
          <AppIcon name="globe" :size="15" />
          {{ t("siteStore") }}
        </a>
        <button
          class="site-models-refresh"
          type="button"
          :disabled="controlsBusy"
          @click="handleRefreshAll"
        >
          <AppIcon name="history" :size="15" />
          {{ combinedRefreshing ? t("refreshing") : t("refreshPage") }}
        </button>
      </div>
    </header>

    <SiteOfficialTokenCard
      :configured="tokenConfigured"
      :enabled-model-count="enabledModelCount"
      :busy="controlsBusy"
      :saving="saving"
      @save-token="emit('saveToken', $event)"
      @clear-token="emit('clearToken')"
    />

    <div
      class="site-official-tabs"
      role="tablist"
      :aria-label="t('officialSiteTablist')"
    >
      <button
        id="official-site-tab-models"
        type="button"
        role="tab"
        class="site-official-tab"
        :class="{ 'is-active': activeTab === 'models' }"
        :aria-selected="activeTab === 'models'"
        aria-controls="official-site-panel-models"
        @click="activeTab = 'models'"
      >
        <span>{{ t("modelsTab") }}</span>
        <span v-if="modelsTabBadge" class="site-official-tab-badge">
          {{ modelsTabBadge }}
        </span>
      </button>
      <button
        v-if="toolCatalog || activeTab === 'tools'"
        id="official-site-tab-tools"
        type="button"
        role="tab"
        class="site-official-tab"
        :class="{ 'is-active': activeTab === 'tools' }"
        :aria-selected="activeTab === 'tools'"
        aria-controls="official-site-panel-tools"
        @click="activeTab = 'tools'"
      >
        {{ siteToolsT("tab") }}
      </button>
      <button
        id="official-site-tab-agent"
        type="button"
        role="tab"
        class="site-official-tab"
        :class="{ 'is-active': activeTab === 'agent' }"
        :aria-selected="activeTab === 'agent'"
        aria-controls="official-site-panel-agent"
        @click="activeTab = 'agent'"
      >
        <span>{{ t("agentTab") }}</span>
        <span v-if="agentTabBadge" class="site-official-tab-badge">
          {{ agentTabBadge }}
        </span>
      </button>
      <button
        id="official-site-tab-mcp"
        type="button"
        role="tab"
        class="site-official-tab"
        :class="{ 'is-active': activeTab === 'mcp' }"
        :aria-selected="activeTab === 'mcp'"
        aria-controls="official-site-panel-mcp"
        @click="activeTab = 'mcp'"
      >
        <span>{{ t("mcpTab") }}</span>
      </button>
    </div>

    <div
      v-if="activeTab === 'models'"
      id="official-site-panel-models"
      role="tabpanel"
      aria-labelledby="official-site-tab-models"
      class="site-official-tab-panel"
    >
      <section class="site-quota-card" :aria-label="t('officialSiteKeyQuota')">
        <div class="site-quota-heading">
          <div>
            <span>{{ t("currentKeyBalance") }}</span>
            <strong>{{
              quota?.unlimited
                ? t("unlimitedQuota")
                : formatQuota(quota?.remaining)
            }}</strong>
          </div>
          <div>
            <span>{{ t("usedTotalQuota") }}</span>
            <strong>
              {{
                quota?.unlimited
                  ? t("valueUnlimited", {
                      arg0: formatQuota(quota.used)
                    })
                  : `${formatQuota(quota?.used)} / ${formatQuota(quota?.total)}`
              }}
            </strong>
          </div>
        </div>
        <div
          v-if="!quota?.unlimited"
          class="site-quota-track"
          role="progressbar"
          :aria-label="t('currentKeyQuotaProgress')"
          :aria-valuenow="quota ? quotaUsedPercentage : undefined"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span :style="{ width: `${quotaUsedPercentage}%` }" />
        </div>
        <div class="site-quota-footer">
          <small>{{ quotaSummary() }}</small>
          <div class="site-quota-footer-actions">
            <button
              v-if="tokenConfigured"
              class="site-models-refresh"
              type="button"
              :disabled="!canOpenTransfer || controlsBusy"
              @click="openTransferDialog"
            >
              {{ t("transferToAgent") }}
            </button>
            <button
              ref="quotaMergeTrigger"
              class="site-models-refresh"
              type="button"
              :disabled="!!mergeDisabledReason || controlsBusy"
              :title="
                mergeDisabledReason ||
                t('transferTheSourceKeySRemainingQuotaToThe')
              "
              @click="quotaMerge.show"
            >
              {{ t("addQuota") }}
            </button>
          </div>
        </div>
      </section>

      <section class="site-model-card" aria-labelledby="site-model-list-title">
        <header>
          <h3 id="site-model-list-title">
            {{ t("modelsFromTheOfficialSite") }}
          </h3>
          <span>
            <template v-if="configuredModels.length"
              >{{ modelT("priceUnit") }} ·
            </template>
            {{
              configuredModels.length
                ? t("valueModels", {
                    arg0: configuredModels.length
                  })
                : t("awaitingConfiguration")
            }}
          </span>
        </header>

        <article
          v-for="model in configuredModels"
          :key="model.id"
          class="site-model-row"
        >
          <span class="site-model-logo">{{
            model.label.slice(0, 1).toUpperCase()
          }}</span>
          <div class="site-model-details">
            <div class="site-model-title-row">
              <span class="site-model-name">
                <strong :title="model.label">{{ model.label }}</strong>
                <span class="site-model-available">{{
                  model.executionMode === "official_agent"
                    ? t("agentTab")
                    : t("available")
                }}</span>
              </span>
              <ModelTokenPrices
                :prices="{ cny: model }"
                :policy="agentSetup.state.value?.transferPolicy"
              />
              <span
                v-if="model.description?.trim()"
                class="site-model-description"
                :title="model.description"
              >
                {{ model.description }}
              </span>
            </div>
            <small>
              {{ model.provider }} · {{ model.modelId
              }}{{
                model.executionMode === "official_agent"
                  ? ""
                  : ` · ${model.api}`
              }}
            </small>
            <ModelTestStatusNote
              v-if="model.executionMode !== 'official_agent'"
              :entry="modelTestEntry(model.id)"
              :current-signature="modelTestConfigSignature(model)"
            />
          </div>
          <div class="site-model-actions">
            <button
              v-if="model.executionMode !== 'official_agent'"
              class="site-model-test"
              type="button"
              :disabled="
                controlsBusy || isModelTesting(model.id) || !model.hasApiKey
              "
              :aria-busy="isModelTesting(model.id)"
              @click="testModel(model)"
            >
              {{
                isModelTesting(model.id) ? t("testing") : t("testConnection")
              }}
            </button>
            <button
              v-if="
                model.executionMode !== 'official_agent' &&
                isModelTesting(model.id)
              "
              class="site-model-test"
              type="button"
              :disabled="controlsBusy || isModelCancelling(model.id)"
              @click="emit('cancelTest', model.id)"
            >
              {{
                isModelCancelling(model.id)
                  ? t("cancelingTest")
                  : t("cancelTest")
              }}
            </button>
            <button
              class="site-model-toggle"
              type="button"
              role="switch"
              :aria-checked="model.enabled !== false"
              :aria-label="
                t('valueEnabledStatus', {
                  arg0: model.label
                })
              "
              :disabled="controlsBusy || !model.hasApiKey"
              @click="toggleModel(model)"
            >
              <span />
            </button>
          </div>
        </article>
        <p v-if="configuredModels.length === 0" class="site-model-empty">
          {{ t("officialSiteModelsAppearHereAfterYouAddA") }}
        </p>
      </section>
    </div>

    <SiteOfficialToolsTab
      v-else-if="activeTab === 'tools'"
      :configured="tokenConfigured"
      :quota="quota"
      :busy="saving || refreshing"
      @settings="emit('toolSettings', $event)"
    />

    <div
      v-else-if="activeTab === 'agent'"
      id="official-site-panel-agent"
      role="tabpanel"
      aria-labelledby="official-site-tab-agent"
      class="site-official-tab-panel"
    >
      <SiteOfficialAgentTab
        :token-configured="tokenConfigured"
        :state="agentSetup.state.value"
        :selected-host="agentSetup.selectedHost.value"
        :busy="agentSetup.busy.value || controlsBusy"
        :selecting-host-id="agentSetup.selectingHostId.value"
        :testing="agentSetup.testing.value"
        :toggling-model-id="agentSetup.togglingModelId.value"
        :list-transfers="agentSetup.listTransfers"
        @open-transfer="openTransferDialog"
        @select-host="agentSetup.selectHost($event)"
        @test-connection="agentSetup.testConnection($event)"
        @manage-projects="projectsDialogHost = $event"
        @set-model-enabled="
          agentSetup.setModelEnabled($event.modelId, $event.enabled)
        "
      />
    </div>

    <div
      v-else
      id="official-site-panel-mcp"
      role="tabpanel"
      aria-labelledby="official-site-tab-mcp"
      class="site-official-tab-panel"
    >
      <SiteOfficialMcpTab :token-configured="tokenConfigured" />
    </div>

    <SiteOfficialQuotaMergeDialog
      v-if="mergeOpen"
      v-model:source-key="sourceKey"
      :pending="mergePending"
      :return-focus="quotaMergeTrigger"
      @close="quotaMerge.close"
      @submit="quotaMerge.submit"
    />

    <SiteOfficialAgentTransferDialog
      v-if="
        transferOpen &&
        agentSetup.state.value?.transferPolicy &&
        agentSetup.state.value.tenantId
      "
      :key="agentSetup.state.value.tenantId"
      :tenant-id="agentSetup.state.value.tenantId"
      :pending="agentSetup.transferring.value"
      :model-quota="agentSetup.state.value?.modelQuota ?? null"
      :fallback-remaining-cny="quota?.remaining"
      :policy="agentSetup.state.value.transferPolicy"
      @close="transferOpen = false"
      @submit="handleTransferSubmit"
    />

    <SiteOfficialAgentProjectsDialog
      v-if="projectsDialogHost"
      :host="projectsDialogHost"
      :list-projects="agentSetup.listHostProjects"
      :delete-project="agentSetup.deleteHostProject"
      @close="projectsDialogHost = null"
    />
  </section>
</template>

<style scoped src="./site-official-models-panel.css"></style>

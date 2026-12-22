<script setup lang="ts">
import { RANK_PLATFORM_IDS } from "@deepwrite/contracts";
import { ref, watch } from "vue";
import type { ChatAssistantSeed } from "../../features/chat-assistant/useChatAssistant";
import { createScopedTranslator } from "../../i18n";
import { uiStorage } from "../../utils/uiStorage";
import AnalysisPageShell from "../analysis-ui/AnalysisPageShell.vue";
import RankPlatformPanel from "./RankPlatformPanel.vue";
import "./rank-radar.css";

const t = createScopedTranslator("extras.rankRadar");
const emit = defineEmits<{ askAssistant: [seed: ChatAssistantSeed] }>();

const STORAGE_KEY = "deepwrite:rank-radar-platform:v1";
const saved = uiStorage().getItem(STORAGE_KEY);
const platform = ref(
  RANK_PLATFORM_IDS.find((item) => item === saved) ?? RANK_PLATFORM_IDS[0]
);
watch(platform, (next) => uiStorage().setItem(STORAGE_KEY, next));
</script>

<template>
  <AnalysisPageShell
    class="rank-radar-page"
    :title="t('title')"
    :description="t('description')"
  >
    <RankPlatformPanel
      :key="platform"
      :platform="platform"
      :platform-name="t(platform)"
      @ask-assistant="emit('askAssistant', $event)"
    >
      <template #tabs>
        <nav class="rank-tabs" role="tablist" :aria-label="t('platformTabs')">
          <button
            v-for="item in RANK_PLATFORM_IDS"
            :key="item"
            type="button"
            role="tab"
            :aria-selected="platform === item"
            @click="platform = item"
          >
            {{ t(item) }}
          </button>
        </nav>
      </template>
    </RankPlatformPanel>
  </AnalysisPageShell>
</template>

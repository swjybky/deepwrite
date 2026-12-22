<script setup lang="ts">
import type { RankPlatformId } from "@deepwrite/contracts";
import { ref } from "vue";
import type { ChatAssistantSeed } from "../../features/chat-assistant/useChatAssistant";
import { createScopedTranslator } from "../../i18n";
import AnalysisPageShell from "../analysis-ui/AnalysisPageShell.vue";
import RankPlatformPanel from "./RankPlatformPanel.vue";
import "./rank-radar.css";

const t = createScopedTranslator("extras.rankRadar");
const emit = defineEmits<{ askAssistant: [seed: ChatAssistantSeed] }>();

// One tab per platform; another platform adds its id here.
const platforms: readonly RankPlatformId[] = ["fanqie"];
const platform = ref<RankPlatformId>("fanqie");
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
            v-for="item in platforms"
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

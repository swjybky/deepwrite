<script setup lang="ts">
import { ref } from "vue";
import type {
  SyncConfig,
  SyncRequest,
  SyncResponse,
  SyncSpace,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { requireMarketplaceLogin } from "../../stores/marketplaceLoginPrompt";
import { deviceSyncT } from "./messages";
import { syncProviderName, syncTime } from "./presentation";

type Provider = "official" | "jianguoyun" | "webdav";
const NUTSTORE = "https://dav.jianguoyun.com/dav/";

const t = deviceSyncT;
const props = defineProps<{
  config: SyncConfig | null;
  /** Spaces used before, to go back to when a new connection was left half way. */
  others: SyncStatus["otherSpaces"];
  /** Opens this way directly instead of asking. */
  initial: Provider | null;
  pending: boolean;
  request(input: SyncRequest): Promise<SyncResponse | null>;
}>();
const emit = defineEmits<{ done: []; cancel: [] }>();

/** The connection being edited, when the form opens for the way already in use. */
const current =
  props.config && props.config.provider !== "official" ? props.config : null;
const provider = ref<Provider | null>(props.initial);
const endpoint = ref(current?.provider === "webdav" ? current.endpoint : "");
const username = ref(current?.username ?? "");
const directory = ref(current?.directory ?? "DeepWriteSync");
const deviceName = ref(props.config?.deviceName ?? t("myComputer"));
const password = ref("");
const advanced = ref(false);
const spaces = ref<SyncSpace[] | null>(null);

async function enableOfficial(): Promise<void> {
  const result = await props.request({
    operation: "official-enable",
    deviceName: deviceName.value.trim() || t("myComputer")
  });
  if (result?.kind === "status") emit("done");
}
async function useOfficial(): Promise<void> {
  const result = await props.request({ operation: "official-overview" });
  if (result?.kind !== "official-overview") return;
  requireMarketplaceLogin(
    result.overview.signedIn,
    () => void enableOfficial()
  );
}
function pick(next: Provider): void {
  if (next === "official") {
    void useOfficial();
    return;
  }
  provider.value = next;
}
async function connect(): Promise<void> {
  if (provider.value !== "jianguoyun" && provider.value !== "webdav") return;
  const result = await props.request({
    operation: "connect",
    config: {
      schemaVersion: 1,
      provider: provider.value,
      endpoint: provider.value === "jianguoyun" ? NUTSTORE : endpoint.value,
      username: username.value,
      directory: directory.value,
      spaceId: current?.spaceId ?? null,
      deviceName: deviceName.value,
      excludedKeys: props.config?.excludedKeys ?? []
    },
    password: password.value
  });
  if (result?.kind !== "spaces") return;
  password.value = "";
  // Only a folder with several spaces leaves something to choose.
  if (result.spaces.length > 1) spaces.value = result.spaces;
  else await join(result.spaces[0]?.id ?? null);
}
async function resume(id: string): Promise<void> {
  const result = await props.request({ operation: "switch", id });
  if (result?.kind === "status") emit("done");
}
async function join(spaceId: string | null): Promise<void> {
  const result = await props.request({ operation: "join", spaceId });
  if (result?.kind === "status") emit("done");
}
if (props.initial === "official") void useOfficial();
</script>

<template>
  <section class="sync-card sync-connection">
    <template v-if="spaces">
      <h2>{{ t("chooseSpace") }}</h2>
      <button
        v-for="space in spaces"
        :key="space.id"
        class="sync-choice-button"
        :disabled="pending"
        @click="join(space.id)"
      >
        <AppIcon name="archive" />
        <span class="sync-row-text">
          <strong>{{ space.name }}</strong>
          <small>{{
            t("spaceSummary", {
              count: space.itemCount,
              time: syncTime(space.lastUpdatedAt ?? space.createdAt)
            })
          }}</small>
        </span>
      </button>
      <div class="sync-actions">
        <button
          class="sync-button secondary"
          :disabled="pending"
          @click="join(null)"
        >
          {{ t("createSpace") }}
        </button>
        <button class="sync-button quiet" @click="spaces = null">
          {{ t("back") }}
        </button>
      </div>
    </template>

    <form
      v-else-if="provider === 'jianguoyun' || provider === 'webdav'"
      class="sync-form"
      @submit.prevent="connect"
    >
      <h2>
        {{
          t("connectTo", {
            name: syncProviderName(provider)
          })
        }}
      </h2>
      <label v-if="provider === 'webdav'"
        >{{ t("serverAddress")
        }}<input
          v-model="endpoint"
          autocomplete="url"
          placeholder="https://example.test/dav/"
      /></label>
      <label
        >{{ t("account") }}<input v-model="username" autocomplete="username"
      /></label>
      <label
        >{{ t("appPassword")
        }}<input
          v-model="password"
          type="password"
          autocomplete="off"
          :placeholder="
            current ? t('keepSavedPassword') : t('enterAppPassword')
          "
      /></label>
      <a
        v-if="provider === 'jianguoyun'"
        href="https://help.jianguoyun.com/?p=2064"
        target="_blank"
        rel="noreferrer"
        >{{ t("getNutstorePassword") }}</a
      >
      <button
        type="button"
        class="sync-button quiet"
        :aria-expanded="advanced"
        @click="advanced = !advanced"
      >
        {{ t("advancedSettings") }}
      </button>
      <template v-if="advanced">
        <label>{{ t("syncDirectory") }}<input v-model="directory" /></label>
        <label
          >{{ t("deviceName") }}<input v-model="deviceName" maxlength="80"
        /></label>
      </template>
      <div class="sync-actions">
        <button class="sync-button" type="submit" :disabled="pending">
          {{ pending ? t("connecting") : t("connect") }}
        </button>
        <button
          type="button"
          class="sync-button quiet"
          :disabled="pending"
          @click="initial ? emit('cancel') : (provider = null)"
        >
          {{ t("back") }}
        </button>
      </div>
    </form>

    <template v-else>
      <h2>{{ t("chooseProvider") }}</h2>
      <button
        v-for="space in others"
        :key="space.id"
        class="sync-choice-button"
        :disabled="pending"
        @click="resume(space.id)"
      >
        <AppIcon name="refresh" />
        <span class="sync-row-text">
          <strong>{{
            t("resumeSpace", { name: syncProviderName(space.provider) })
          }}</strong>
          <small v-if="space.directory">{{ space.directory }}</small>
        </span>
      </button>
      <button
        class="sync-choice-button"
        :disabled="pending"
        @click="pick('official')"
      >
        <AppIcon name="logo" />
        <span class="sync-row-text">{{ t("official") }}</span>
        <span class="sync-kind">{{ t("free") }}</span>
      </button>
      <button
        class="sync-choice-button"
        :disabled="pending"
        @click="pick('jianguoyun')"
      >
        <AppIcon name="archive" />
        <span class="sync-row-text">{{ t("nutstore") }}</span>
      </button>
      <button
        class="sync-choice-button"
        :disabled="pending"
        @click="pick('webdav')"
      >
        <AppIcon name="globe" />
        <span class="sync-row-text">{{ t("otherWebdav") }}</span>
      </button>
      <button v-if="initial" class="sync-button quiet" @click="emit('cancel')">
        {{ t("back") }}
      </button>
    </template>
  </section>
</template>

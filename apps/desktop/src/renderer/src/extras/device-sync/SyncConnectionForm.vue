<script setup lang="ts">
import { deviceSyncT } from "./messages";
import { onMounted, ref } from "vue";
import type {
  OfficialSyncOverview,
  SyncConfig,
  SyncRequest,
  SyncResponse,
  SyncSpace
} from "@deepwrite/contracts/renderer";
import PopupSelect from "../../components/PopupSelect.vue";

const t = deviceSyncT;
const props = defineProps<{
  config: SyncConfig | null;
  pending: boolean;
  request(input: SyncRequest): Promise<SyncResponse | null>;
}>();
const emit = defineEmits<{ done: [] }>();
const nutstore = "https://dav.jianguoyun.com/dav/";
const provider = ref<"official" | "jianguoyun" | "webdav">(
  props.config?.provider ?? "official"
);
const endpoint = ref(
  props.config && props.config.provider !== "official"
    ? props.config.endpoint
    : nutstore
);
const username = ref(
  props.config && props.config.provider !== "official"
    ? props.config.username
    : ""
);
const directory = ref(
  props.config && props.config.provider !== "official"
    ? props.config.directory
    : "DeepWriteSync"
);
const deviceName = ref(props.config?.deviceName ?? t("myComputer"));
const autoSyncOnline = ref(
  props.config?.provider === "official" ? props.config.autoSyncOnline : true
);
const password = ref("");
const advanced = ref(false);
const spaces = ref<SyncSpace[] | null>(null);
const overview = ref<OfficialSyncOverview | null>(null);

onMounted(async () => {
  const res = await props.request({ operation: "official-overview" });
  if (res?.kind === "official-overview") overview.value = res.overview;
});

async function connect() {
  if (provider.value === "official") {
    const result = await props.request({
      operation: "official-enable",
      deviceName: deviceName.value.trim() || t("myComputer"),
      autoSyncOnline: autoSyncOnline.value
    });
    if (result?.kind === "status") emit("done");
    return;
  }
  const result = await props.request({
    operation: "connect",
    config: {
      schemaVersion: 1,
      provider: provider.value,
      endpoint: endpoint.value,
      username: username.value,
      directory: directory.value,
      spaceId:
        props.config && props.config.provider !== "official"
          ? props.config.spaceId
          : null,
      deviceName: deviceName.value,
      excludedKeys: props.config?.excludedKeys ?? []
    },
    password: password.value
  });
  if (result?.kind === "spaces") {
    password.value = "";
    spaces.value = result.spaces;
  }
}
async function join(spaceId: string | null) {
  const result = await props.request({ operation: "join", spaceId });
  if (result?.kind === "status") emit("done");
}
</script>

<template>
  <section class="sync-card sync-connection">
    <template v-if="spaces">
      <h2>{{ t("chooseSyncSpace") }}</h2>
      <p>{{ t("joinSpaceDescription") }}</p>
      <button
        v-for="space in spaces"
        :key="space.id"
        class="sync-button secondary"
        :disabled="pending"
        @click="join(space.id)"
      >
        {{ space.name }}
        <small>{{
          t("spaceSummary", {
            count: space.itemCount,
            date: (space.lastUpdatedAt ?? space.createdAt).slice(0, 10)
          })
        }}</small>
      </button>
      <button class="sync-button" :disabled="pending" @click="join(null)">
        {{ t("createWritingSpace") }}
      </button>
      <button class="sync-button quiet" @click="spaces = null">
        {{ t("backToConnection") }}
      </button>
    </template>
    <form v-else class="sync-form" @submit.prevent="connect">
      <h2>{{ t("connectCloudStorage") }}</h2>
      <p>{{ t("manualSyncDescription") }}</p>
      <label>{{ t("cloudProvider") }}</label>
      <PopupSelect
        :model-value="provider"
        :accessible-label="t('cloudProvider')"
        :options="[
          { value: 'official', label: t('officialSync') },
          { value: 'jianguoyun', label: t('nutstore') },
          { value: 'webdav', label: t('otherWebdav') }
        ]"
        @update:model-value="
          (value) => {
            provider =
              value === 'official'
                ? 'official'
                : value === 'jianguoyun'
                  ? 'jianguoyun'
                  : 'webdav';
            if (provider === 'jianguoyun') endpoint = nutstore;
          }
        "
      />
      <template v-if="provider === 'official'">
        <p class="sync-official-note">
          {{
            overview?.signedIn
              ? t("officialAccountReady")
              : t("officialSignInRequired")
          }}
        </p>
        <div class="sync-official-specs">
          <span>{{ t("officialSpecRelay") }}</span>
          <span>{{ t("officialSpecStaging") }}</span>
          <span>{{ t("officialSpecDevices") }}</span>
        </div>
        <label>
          {{ t("deviceName") }}
          <input v-model="deviceName" :aria-label="t('deviceName')" />
        </label>
        <label class="sync-inline-check">
          <input v-model="autoSyncOnline" type="checkbox" />
          <span>
            <strong>{{ t("officialAutoSyncTitle") }}</strong>
            <small>{{ t("officialAutoSyncHint") }}</small>
          </span>
        </label>
        <button class="sync-button" type="submit" :disabled="pending">
          {{
            pending
              ? t("officialEnabling")
              : config?.provider === "official"
                ? t("officialSaveAction")
                : t("officialEnableAction")
          }}
        </button>
      </template>
      <template v-else>
        <label v-if="provider === 'webdav'"
          >{{ t("serverAddress")
          }}<input
            v-model="endpoint"
            :aria-label="t('webdavAddress')"
            autocomplete="url"
            placeholder="https://example.test/dav/"
        /></label>
        <label
          >{{ t("account")
          }}<input
            v-model="username"
            :aria-label="t('storageAccount')"
            autocomplete="username"
        /></label>
        <label
          >{{ t("appPassword")
          }}<input
            v-model="password"
            :aria-label="t('storageAppPassword')"
            type="password"
            autocomplete="off"
            :placeholder="
              config ? t('keepSavedPassword') : t('enterAppPassword')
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
        <template v-if="advanced"
          ><label
            >{{ t("syncDirectory")
            }}<input
              v-model="directory"
              :aria-label="t('syncDirectory')" /></label
          ><label
            >{{ t("deviceName")
            }}<input
              v-model="deviceName"
              :aria-label="t('deviceName')" /></label
        ></template>
        <button class="sync-button" type="submit" :disabled="pending">
          {{ pending ? t("verifyingConnection") : t("connectContinue") }}
        </button>
      </template>
    </form>
  </section>
</template>

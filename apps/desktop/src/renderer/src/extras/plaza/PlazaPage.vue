<script setup lang="ts">
import { computed, inject, onMounted, ref } from "vue";
import type {
  MarketplaceSession,
  PlazaContentType,
  PlazaSummary
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../api/deepwrite";
import AppIcon from "../../components/AppIcon.vue";
import MarketplaceAuthForm from "../../components/MarketplaceAuthForm.vue";
import MarketplaceBindEmail from "../../components/MarketplaceBindEmail.vue";
import { manualRevisionUiKey } from "../../composables/manualRevisionUiBridge";
import PlazaBrowse from "./PlazaBrowse.vue";
import PlazaDetail from "./PlazaDetail.vue";
import PlazaLoadDialog from "./PlazaLoadDialog.vue";
import PlazaMine from "./PlazaMine.vue";
import PlazaPublish from "./PlazaPublish.vue";
import { plazaT as t, sharedT } from "./plazaLabels";
import { usePlaza, type PlazaTab } from "./usePlaza";
import { usePlazaPublish } from "./usePlazaPublish";

const props = defineProps<{
  contentType: PlazaContentType;
  initialSession: MarketplaceSession | null;
}>();
const emit = defineEmits<{ sessionChange: [session: MarketplaceSession] }>();

const bridge = inject(manualRevisionUiKey, null);
const api = () => deepwriteApi();
const plaza = usePlaza({
  contentType: props.contentType,
  api,
  initialSession: props.initialSession,
  onSessionChange: (session) => emit("sessionChange", session)
});
const form = usePlazaPublish({
  contentType: props.contentType,
  api,
  books: () => bridge?.books() ?? [],
  onSubmitted: async () => {
    tab.value = "mine";
    await plaza.loadMine(1);
  }
});
const {
  session,
  authenticated,
  tab,
  detail,
  loadTarget,
  deleteTarget,
  deletePending
} = plaza;

const available = Boolean(deepwriteApi()?.plaza);
const opening = ref(false);
const title = computed(() =>
  t(props.contentType === "dw_preset" ? "presetTitle" : "experienceTitle")
);
const tabs = computed<{ id: PlazaTab; label: string }[]>(() => [
  { id: "browse", label: sharedT("tabBrowse") },
  { id: "mine", label: sharedT("tabMine") },
  { id: "publish", label: t("publish") }
]);

function selectTab(next: PlazaTab): void {
  tab.value = next;
  if (next === "publish") void form.loadSources();
}

async function edit(item: PlazaSummary): Promise<void> {
  if (opening.value) return;
  opening.value = true;
  await form.loadSources();
  if (await form.startEdit(item)) tab.value = "publish";
  opening.value = false;
}

onMounted(() => {
  if (available) void plaza.restoreSession();
});
</script>

<template>
  <section class="team-plaza-page" data-plaza-scroll :aria-label="title">
    <header class="page-header">
      <div>
        <span class="eyebrow">{{ sharedT("eyebrow") }}</span>
        <h1>{{ title }}</h1>
      </div>
      <div v-if="authenticated && session" class="account">
        <span>{{ session.user?.displayName }}</span>
        <MarketplaceBindEmail
          :key="session.user?.id ?? 'account'"
          :session="session"
          @updated="plaza.applySession"
        />
        <button type="button" class="secondary-button" @click="plaza.logout()">
          {{ sharedT("signOut") }}
        </button>
      </div>
    </header>

    <div v-if="session?.insecureTransport" class="insecure-warning" role="note">
      <AppIcon name="globe" :size="17" />
      <div>
        <strong>{{ sharedT("insecureTitle") }}</strong>
        <span>{{ sharedT("insecureDescription") }}</span>
      </div>
    </div>

    <div v-if="!available" class="plaza-empty">
      <strong>{{ sharedT("desktopUnavailable") }}</strong>
    </div>
    <div v-else-if="session === null" class="plaza-empty">
      <span>{{ sharedT("restoringSession") }}</span>
    </div>
    <MarketplaceAuthForm
      v-else-if="!authenticated"
      @authenticated="plaza.signedIn"
    />

    <template v-else>
      <nav class="plaza-tabs" :aria-label="title">
        <button
          v-for="item in tabs"
          :key="item.id"
          type="button"
          :class="{ active: tab === item.id }"
          :aria-current="tab === item.id ? 'page' : undefined"
          @click="selectTab(item.id)"
        >
          {{ item.label }}
        </button>
      </nav>
      <div class="plaza-content">
        <PlazaBrowse v-if="tab === 'browse'" :plaza="plaza" />
        <PlazaMine
          v-else-if="tab === 'mine'"
          :plaza="plaza"
          @edit="edit"
          @publish="selectTab('publish')"
        />
        <PlazaPublish v-else :form="form" />
      </div>
    </template>

    <PlazaDetail
      v-if="detail && !loadTarget"
      :detail="detail"
      :action="plaza.useAction(detail)"
      @close="detail = null"
      @like="plaza.toggleLike(detail)"
      @use="plaza.use(detail)"
    />
    <PlazaLoadDialog
      v-if="loadTarget"
      :item="loadTarget"
      @close="loadTarget = null"
      @loaded="plaza.experienceLoaded(loadTarget)"
    />

    <Teleport to="body">
      <div
        v-if="deleteTarget"
        class="plaza-modal-backdrop"
        @mousedown.self="!deletePending && (deleteTarget = null)"
      >
        <section
          class="plaza-modal delete-modal"
          role="alertdialog"
          aria-modal="true"
          :aria-label="sharedT('destructiveAction')"
        >
          <header>
            <h2>{{ sharedT("deleteTitle", { title: deleteTarget.title }) }}</h2>
          </header>
          <p>{{ t("deleteDescription") }}</p>
          <footer>
            <button
              class="secondary-button"
              type="button"
              :disabled="deletePending"
              @click="deleteTarget = null"
            >
              {{ sharedT("cancel") }}
            </button>
            <button
              class="danger-button"
              type="button"
              :disabled="deletePending"
              @click="plaza.confirmDelete()"
            >
              {{
                deletePending ? sharedT("deleting") : sharedT("confirmDelete")
              }}
            </button>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-page.css"></style>

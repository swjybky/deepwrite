<script setup lang="ts">
import { computed, inject, ref, shallowRef } from "vue";
import type {
  AgentTeamCatalogSnapshot,
  CatalogSnapshot,
  PlazaMyPublication
} from "@deepwrite/contracts";
import { deepwriteApi } from "../../../api/deepwrite";
import { manualRevisionUiKey } from "../../../composables/manualRevisionUiBridge";
import { uiConfirm } from "../../../ui-confirm";
import TeamPlazaPublish from "../../agent-team-marketplace/TeamPlazaPublish.vue";
import { useTeamPlazaPublish } from "../../agent-team-marketplace/useTeamPlazaPublish";
import SkillPlazaPublish from "../../skill-marketplace/SkillPlazaPublish.vue";
import { useSkillPublish } from "../../skill-marketplace/useSkillPublish";
import PlazaPublish from "../PlazaPublish.vue";
import { usePlazaPublish } from "../usePlazaPublish";
import WritingPublish from "../writing/WritingPublish.vue";
import WritingReader from "../writing/WritingReader.vue";
import PlazaPublications from "./PlazaPublications.vue";
import PublicationDialogs from "./PublicationDialogs.vue";
import {
  plazaPublishLabel,
  publicationTarget,
  type PlazaKind
} from "./plazaKinds";
import { shellT as t } from "./shellLabels";
import type { PlazaAccount } from "./usePlazaAccount";

const props = defineProps<{
  active: boolean;
  account: PlazaAccount;
  kinds: readonly PlazaKind[];
  catalogSnapshot: CatalogSnapshot | null;
  catalog: AgentTeamCatalogSnapshot | null;
}>();
const emit = defineEmits<{
  refreshCatalog: [];
  catalogChange: [catalog: AgentTeamCatalogSnapshot];
}>();

const api = () => deepwriteApi();
const bridge = inject(manualRevisionUiKey, null);
const root = ref<HTMLElement>();
const publications = ref<InstanceType<typeof PlazaPublications>>();
const dialogs = ref<InstanceType<typeof PublicationDialogs>>();
/** The form on screen; null shows the publications. */
const formKind = ref<PlazaKind | null>(null);
const formChanged = ref(false);
const editing = shallowRef<PlazaMyPublication | null>(null);
const opening = ref(false);
/** The writing sample being read in place of the list. */
const readingId = ref("");

const { account } = props;
const books = () => bridge?.books() ?? [];
const forms = {
  skills: useSkillPublish({
    api,
    account,
    catalog: () => props.catalogSnapshot,
    onSubmitted: submitted
  }),
  teams: useTeamPlazaPublish({
    api,
    catalog: () => props.catalog,
    onSubmitted: submitted
  }),
  presets: usePlazaPublish({
    contentType: "dw_preset",
    api,
    books,
    onSubmitted: submitted
  }),
  experiences: usePlazaPublish({
    contentType: "experience",
    api,
    books,
    onSubmitted: submitted
  })
};

const heading = computed(() =>
  editing.value
    ? t("editTitle", { title: editing.value.title })
    : formKind.value
      ? plazaPublishLabel(formKind.value)
      : ""
);

function toTop(): void {
  root.value?.closest("[data-plaza-scroll]")?.scrollTo({ top: 0 });
}
function show(kind: PlazaKind | null): void {
  formKind.value = kind;
  formChanged.value = false;
  toTop();
}
function open(item: PlazaMyPublication): void {
  if (item.kind !== "writing_sample") {
    void dialogs.value?.open(item);
    return;
  }
  readingId.value = item.id;
  toTop();
}
function resetForm(kind: PlazaKind): void {
  editing.value = null;
  if (kind !== "writing") forms[kind].reset();
}
function back(): void {
  if (formKind.value) resetForm(formKind.value);
  show(null);
}
async function submitted(): Promise<void> {
  editing.value = null;
  show(null);
  publications.value?.showAll();
}

async function create(kind: PlazaKind): Promise<boolean> {
  if (formKind.value === kind && !editing.value) return true;
  if (
    formChanged.value &&
    !(await uiConfirm({
      message: t("discardDraft", { target: plazaPublishLabel(kind) }),
      confirmLabel: t("discard"),
      danger: true
    }))
  )
    return false;
  readingId.value = "";
  resetForm(kind);
  show(kind);
  if (kind === "presets" || kind === "experiences")
    void forms[kind].loadSources();
  return true;
}
defineExpose({ create });

async function startEdit(item: PlazaMyPublication): Promise<boolean> {
  const target = publicationTarget(item);
  if (target.kind === "skills") return forms.skills.startEdit(target);
  if (target.kind === "teams") {
    forms.teams.startEdit(item);
    return true;
  }
  if (target.kind === "writing") return true;
  await forms[target.kind].loadSources();
  return forms[target.kind].startEdit({
    ...item,
    contentType: target.contentType
  });
}
async function edit(item: PlazaMyPublication): Promise<void> {
  if (opening.value) return;
  opening.value = true;
  if (await startEdit(item)) {
    editing.value = item;
    show(publicationTarget(item).kind);
  }
  opening.value = false;
}
</script>

<template>
  <div ref="root">
    <div v-show="!formKind && !readingId">
      <div class="new-row">
        <button
          v-for="item in kinds"
          :key="item"
          type="button"
          @click="account.requireLogin(() => create(item))"
        >
          <i aria-hidden="true">+</i>{{ plazaPublishLabel(item) }}
        </button>
      </div>
      <PlazaPublications
        ref="publications"
        :active="active"
        :account="account"
        @open="open"
        @edit="edit"
      />
    </div>
    <section
      v-if="formKind"
      class="form-page"
      :aria-label="heading"
      @input="formChanged = true"
    >
      <button type="button" class="back" @click="back">
        <span aria-hidden="true">← </span>{{ t("backToPublications") }}
      </button>
      <h2>{{ heading }}</h2>
      <SkillPlazaPublish v-if="formKind === 'skills'" :form="forms.skills" />
      <TeamPlazaPublish
        v-else-if="formKind === 'teams'"
        :form="forms.teams"
        :catalog-loaded="catalog !== null"
      />
      <PlazaPublish
        v-else-if="formKind === 'presets' || formKind === 'experiences'"
        :key="formKind"
        :form="forms[formKind]"
      />
      <WritingPublish
        v-else
        :key="editing?.id ?? ''"
        v-bind="editing ? { editing } : {}"
        @published="submitted"
        @cancel="back"
      />
    </section>
    <WritingReader
      v-if="readingId"
      :id="readingId"
      mine
      :session="account.session"
      @back="readingId = ''"
    />
    <PublicationDialogs
      ref="dialogs"
      :account="account"
      :catalog-snapshot="catalogSnapshot"
      :catalog="catalog"
      @refresh-catalog="emit('refreshCatalog')"
      @catalog-change="emit('catalogChange', $event)"
    />
  </div>
</template>

<style scoped>
.new-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
  gap: 10px;
  margin-bottom: 28px;
}
.new-row button {
  min-height: 58px;
  border: 1px solid var(--theme-line);
  border-radius: 12px;
  color: var(--text-primary);
  background: var(--surface-raised);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.new-row button:hover {
  border-color: var(--accent);
  background: var(--surface-hover);
}
.new-row i {
  margin-right: 6px;
  color: var(--accent);
  font-style: normal;
}
.form-page {
  max-width: 860px;
}
.form-page > h2 {
  margin: 8px 0 0;
  font-size: 20px;
  line-height: 1.35;
}
.back {
  border: 0;
  padding: 4px 0;
  color: var(--text-secondary);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.back:hover {
  color: var(--text-primary);
}
.new-row button:focus-visible,
.back:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import MarkdownContent from "../../components/MarkdownContent.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import {
  contentTypeLabel,
  skillKindLabel,
  skillPlazaT as t
} from "./skillMarketplaceLabels";
import type { SkillDetailSection, SkillPlazaController } from "./useSkillPlaza";

const props = defineProps<{ plaza: SkillPlazaController }>();
const { detail, installPreview, installTargetLibraryId, installPending } =
  props.plaza;

const sectionId = ref("");
const skillId = ref("");
watch(detail, (next, previous) => {
  // Liking replaces the detail; only another item starts at its first skill.
  if (next?.content !== previous?.content) sectionId.value = skillId.value = "";
});
const section = computed(
  () =>
    detail.value?.sections.find(({ id }) => id === sectionId.value) ??
    detail.value?.sections[0]
);
const skill = computed(
  () =>
    section.value?.skills.find(({ id }) => id === skillId.value) ??
    section.value?.skills[0]
);

const targetLibraryOptions = computed(() => [
  { value: "", label: t("installAsUnboundSkill") },
  ...(props.plaza.catalog()?.skills ?? [])
    .filter((library) => !library.isBuiltin && !library.isUnbound)
    .map((library) => ({
      value: library.id,
      label: library.title,
      description: t("valueValueValueSkills", {
        arg0: library.customTag ?? skillKindLabel(library.skillKind),
        arg2: library.entries.length
      })
    }))
]);

function selectSection(next: SkillDetailSection): void {
  sectionId.value = next.id;
  skillId.value = "";
}
function close(): void {
  detail.value = null;
}
function closeInstall(): void {
  if (!installPending.value) installPreview.value = null;
}
function installDetail(): void {
  if (!detail.value) return;
  void props.plaza.prepareInstall(detail.value.content);
  close();
}
</script>

<template>
  <Teleport to="body">
    <div v-if="detail" class="plaza-modal-backdrop" @mousedown.self="close">
      <section
        class="plaza-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="t('skillDetails')"
      >
        <header>
          <div>
            <span
              >{{ contentTypeLabel(detail.content.contentType) }} · v{{
                detail.content.version
              }}</span
            >
            <h2>{{ detail.content.title }}</h2>
          </div>
          <button type="button" :aria-label="t('closeDetails')" @click="close">
            ×
          </button>
        </header>
        <div class="modal-scroll">
          <p class="plaza-muted overview">
            {{
              detail.content.overview ||
              t("theAuthorHasNotProvidedADescription")
            }}
          </p>
          <div
            v-if="
              detail.content.contentType === 'group' && detail.sections.length
            "
            class="category-tabs"
            role="tablist"
            :aria-label="t('selectSkillGroupCategory')"
          >
            <button
              v-for="item in detail.sections"
              :key="item.id"
              type="button"
              role="tab"
              :aria-selected="section?.id === item.id"
              :class="{ active: section?.id === item.id }"
              @click="selectSection(item)"
            >
              <span v-if="item.kind" class="badge accent">{{
                skillKindLabel(item.kind)
              }}</span>
              <span class="category-label">{{ item.title }}</span>
            </button>
          </div>
          <div
            v-if="
              detail.content.contentType !== 'skill' && section?.skills.length
            "
            class="skill-tabs"
            role="tablist"
            :aria-label="t('selectASkillToView')"
          >
            <button
              v-for="item in section.skills"
              :id="`detail-skill-tab-${item.id}`"
              :key="item.id"
              type="button"
              role="tab"
              :aria-selected="skill?.id === item.id"
              :aria-controls="`detail-skill-panel-${item.id}`"
              :class="{ active: skill?.id === item.id }"
              @click="skillId = item.id"
            >
              {{ item.title }}
            </button>
          </div>
          <article
            v-if="skill"
            :id="`detail-skill-panel-${skill.id}`"
            role="tabpanel"
            :aria-labelledby="
              detail.content.contentType === 'skill'
                ? undefined
                : `detail-skill-tab-${skill.id}`
            "
          >
            <h3>{{ skill.title }}</h3>
            <MarkdownContent :content="skill.content" />
          </article>
          <p v-else class="stable-help">
            {{ t("noSkillsAvailableToViewInThisContent") }}
          </p>
        </div>
        <footer>
          <button
            v-if="detail.likes"
            type="button"
            class="text-button"
            :aria-pressed="detail.likes.likedByMe"
            :aria-label="t('like')"
            @click="
              plaza.toggleLike({
                contentType: detail.content.contentType,
                id: detail.content.id,
                ...detail.likes
              })
            "
          >
            <span :class="{ liked: detail.likes.likedByMe }">♥</span>
            {{ detail.likes.likeCount }}
          </button>
          <button type="button" class="secondary-button" @click="close">
            {{ t("close") }}
          </button>
          <button
            v-if="detail.content.status === 'published'"
            type="button"
            class="primary-button"
            :disabled="installPending || plaza.isInstalled(detail.content)"
            @click="installDetail"
          >
            {{
              plaza.isInstalled(detail.content) ? t("installed") : t("install")
            }}
          </button>
        </footer>
      </section>
    </div>

    <div
      v-if="installPreview"
      class="plaza-modal-backdrop"
      @mousedown.self="closeInstall"
    >
      <section
        class="plaza-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="t('installSkillContent')"
      >
        <header>
          <div>
            <span>{{ t("installationPreview") }}</span>
            <h2>{{ installPreview.title }}</h2>
          </div>
          <button type="button" :aria-label="t('close')" @click="closeInstall">
            ×
          </button>
        </header>
        <div class="modal-scroll">
          <p v-if="installPreview.alreadyInstalled" class="stable-help">
            {{
              t("versionIsInstalledNewRemoteVersionsAreMessage", {
                arg0: installPreview.version
              })
            }}
          </p>
          <p v-if="installPreview.orderNotice" class="stable-help">
            {{ installPreview.orderNotice }}
          </p>
          <label v-if="installPreview.ref.contentType === 'skill'">
            <span>{{ t("installLocation") }}</span>
            <PopupSelect
              v-model="installTargetLibraryId"
              :options="targetLibraryOptions"
              :accessible-label="t('installLocation')"
              :disabled="installPending"
              :menu-z-index="2200"
            />
          </label>
          <article
            v-for="bucket in installPreview.buckets"
            :key="bucket.kind"
            class="install-bucket"
          >
            <div
              v-if="installPreview.ref.contentType !== 'skill'"
              class="plaza-row"
            >
              <strong>{{ skillKindLabel(bucket.kind) }}</strong
              ><span>{{
                t("skillsMessageDetail", { arg0: bucket.entries.length })
              }}</span>
            </div>
            <ol>
              <li
                v-for="entry in bucket.entries"
                :key="entry.marketplaceSkillId"
              >
                {{ entry.title }}
              </li>
            </ol>
          </article>
        </div>
        <footer>
          <button
            class="secondary-button"
            type="button"
            :disabled="installPending"
            @click="closeInstall"
          >
            {{ t("cancel") }}
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="installPending || installPreview.alreadyInstalled"
            @click="plaza.confirmInstall()"
          >
            {{
              installPending
                ? t("installing")
                : installPreview.alreadyInstalled
                  ? t("installed")
                  : t("installLabel")
            }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.overview {
  margin-bottom: 18px;
}
h3 {
  margin-top: 0;
}
.category-tabs,
.skill-tabs {
  display: flex;
  overflow-x: auto;
  scrollbar-width: thin;
}
.category-tabs {
  gap: 8px;
  margin-bottom: 8px;
}
.category-tabs button {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  max-width: min(300px, 76vw);
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  padding: 8px 11px;
  color: var(--text-secondary);
  background: var(--surface-main);
  cursor: pointer;
}
.category-tabs button.active {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--theme-line));
  color: var(--text-primary);
  background: var(--accent-soft);
}
.category-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.skill-tabs {
  gap: 6px;
  margin-bottom: 18px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  padding: 4px;
  background: var(--surface-muted);
}
.skill-tabs button {
  flex: 0 0 auto;
  max-width: min(260px, 68vw);
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: 7px;
  padding: 8px 12px;
  color: var(--text-secondary);
  background: transparent;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.category-tabs button:hover:not(.active),
.skill-tabs button:hover:not(.active) {
  color: var(--text-primary);
  background: var(--surface-hover);
}
.skill-tabs button.active {
  border-color: var(--theme-line);
  color: var(--text-primary);
  background: var(--surface-raised);
}
.category-tabs button:focus-visible,
.skill-tabs button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.install-bucket {
  display: grid;
  gap: 10px;
  margin-top: 10px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  padding: 12px;
  background: var(--surface-main);
}
.install-bucket ol {
  margin: 0;
  padding-left: 23px;
  color: var(--text-secondary);
}
</style>

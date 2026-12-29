<script lang="ts">
import type { IconName } from "../../types/workspace";

export interface BookManagementSection<Id extends string = string> {
  id: Id;
  group: "structure" | "settings" | "context";
  label: string;
  title?: string;
  description?: string;
  icon?: IconName;
  badge?: string | number | undefined;
}
</script>

<script setup lang="ts" generic="Id extends string">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import type { ManualRevisionWorkspace } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../../i18n";
import AppIcon from "../AppIcon.vue";
import BookManagementName from "../BookManagementName.vue";
import ManualRevisionExperiencePanel from "../ManualRevisionExperiencePanel.vue";
import ManualRevisionTransferDialog from "../ManualRevisionTransferDialog.vue";
import { useBookManagementExperience } from "./useBookManagementExperience";

const EXPERIENCE_SECTION = "distilled-experience";
const t = createScopedTranslator("components.plotStructureDialog");
const revisionT = createScopedTranslator("components.manualRevisions");
const props = defineProps<{
  open: boolean;
  bookTitle: string;
  bookType: string;
  sections: readonly BookManagementSection<Id>[];
  active: Id;
  pending?: boolean | undefined;
  childOpen?: boolean | undefined;
  /** Adds the distilled experience section for this book. */
  revisionBook?: { workspace: ManualRevisionWorkspace; bookId: string } | null;
}>();
const emit = defineEmits<{ close: []; rename: []; select: [id: Id] }>();
const titleId = useId();
const sectionId = useId();
const dialog = ref<HTMLElement>();
const content = ref<HTMLElement>();
const experience = useBookManagementExperience({
  open: () => props.open,
  book: () => props.revisionBook,
  close: () => void requestClose()
});
const nested = computed(
  () => props.childOpen || Boolean(experience?.childOpen.value)
);
let trigger: HTMLElement | null = null;
let childTrigger: HTMLElement | null = null;

const DEFAULT_GROUP_ICON: Record<BookManagementSection["group"], IconName> = {
  structure: "list",
  settings: "settings",
  context: "file"
};

function sectionIcon(section: BookManagementSection): IconName {
  return section.icon ?? DEFAULT_GROUP_ICON[section.group];
}

const experienceSection = computed<BookManagementSection | null>(() =>
  experience?.book.value
    ? {
        id: EXPERIENCE_SECTION,
        group: "context",
        icon: "book",
        label: revisionT("section")
      }
    : null
);
const allSections = computed<BookManagementSection[]>(() =>
  experienceSection.value
    ? [...props.sections, experienceSection.value]
    : [...props.sections]
);
const groups = computed(() =>
  (["structure", "settings", "context"] as const)
    .map((id) => ({
      id,
      label: t(id),
      sections: allSections.value.filter((section) => section.group === id)
    }))
    .filter(({ sections }) => sections.length)
);
const showsExperience = computed(
  () => Boolean(experienceSection.value) && Boolean(experience?.active.value)
);
const current = computed(() => {
  const id = showsExperience.value ? EXPERIENCE_SECTION : props.active;
  return allSections.value.find((section) => section.id === id);
});

async function select(id: string): Promise<void> {
  if (id === current.value?.id) return;
  if (experience && id === EXPERIENCE_SECTION) {
    experience.active.value = true;
    return;
  }
  if (experience?.active.value) {
    if (!(await experience.leave())) return;
    experience.active.value = false;
  }
  emit("select", id as Id);
}
async function requestClose(): Promise<void> {
  if (experience?.active.value && !(await experience.leave())) return;
  emit("close");
}

function modal(): HTMLElement | null | undefined {
  return nested.value
    ? document.querySelector<HTMLElement>(
        '.book-management-child [role="dialog"], .book-management-child [role="alertdialog"]'
      )
    : dialog.value;
}

function focusable(element: HTMLElement): HTMLElement[] {
  return Array.from(
    element.querySelectorAll<HTMLElement>(
      "button, input, textarea, select, a[href], [tabindex]"
    )
  ).filter(
    (item) =>
      item.tabIndex >= 0 &&
      !item.matches(":disabled") &&
      item.getClientRects().length
  );
}

function focus(element?: HTMLElement | null): void {
  element?.focus({ preventScroll: true });
}

function handleKeys(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  if (event.key === "Escape" && experience?.childOpen.value) {
    // Otherwise the workspace's own Escape closes this dialog underneath.
    event.preventDefault();
    return;
  }
  const element = modal();
  if (
    !element ||
    (event.target as HTMLElement)?.closest?.(".popup-select-menu") ||
    (event.target as HTMLElement)?.closest?.(".book-management-row-menu")
  )
    return;
  if (event.key === "Escape") {
    if (document.querySelector(".book-management-row-menu")) return;
    if (!nested.value) {
      event.preventDefault();
      void requestClose();
    }
  }
  if (event.key !== "Tab") return;
  const items = focusable(element);
  const first = items[0];
  const last = items.at(-1);
  const active = document.activeElement;
  if (
    !items.length ||
    !element.contains(active) ||
    (event.shiftKey && (active === first || active === element)) ||
    (!event.shiftKey && active === last)
  ) {
    event.preventDefault();
    focus((event.shiftKey ? last : first) ?? element);
  }
}

function restoreTrigger(): void {
  document.removeEventListener("keydown", handleKeys);
  const previous = trigger;
  trigger = null;
  void nextTick(() => {
    if (previous?.isConnected && document.activeElement === document.body)
      focus(previous);
  });
}

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      restoreTrigger();
      return;
    }
    trigger = document.activeElement as HTMLElement | null;
    document.addEventListener("keydown", handleKeys);
    await nextTick();
    focus(
      dialog.value?.querySelector<HTMLElement>(
        ".dialog-close:not(:disabled)"
      ) ?? dialog.value
    );
  },
  { immediate: true }
);
watch(
  nested,
  async (open) => {
    if (open) childTrigger = document.activeElement as HTMLElement | null;
    await nextTick();
    const element = modal();
    if (!element) return;
    if (open) {
      element.tabIndex = -1;
      if (!element.contains(document.activeElement)) {
        const items = focusable(element);
        focus(
          items.find((item) => item.hasAttribute("autofocus")) ??
            items.find((item) =>
              item.matches('input, textarea, [role="combobox"]')
            ) ??
            items[0] ??
            element
        );
      }
    } else {
      focus(childTrigger);
      if (!element.contains(document.activeElement))
        focus(
          element.querySelector<HTMLElement>('[aria-current="true"]') ?? element
        );
      childTrigger = null;
    }
  },
  { flush: "sync" }
);
watch(
  () => current.value?.id,
  () => {
    if (content.value) content.value.scrollTop = 0;
  }
);
onBeforeUnmount(restoreTrigger);
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="dialog-backdrop book-management-backdrop"
      @mousedown.self="!nested && requestClose()"
    >
      <section
        ref="dialog"
        class="workspace-dialog book-management-dialog"
        role="dialog"
        :aria-modal="nested ? undefined : true"
        :aria-hidden="nested || undefined"
        :aria-labelledby="titleId"
        :inert="nested"
        tabindex="-1"
      >
        <header>
          <h2 :id="titleId">
            {{ t("managementTitle", { arg0: bookType }) }}
          </h2>
          <button
            class="dialog-close"
            type="button"
            :aria-label="t('close')"
            :disabled="pending || experience?.busy.value"
            @click="requestClose"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <BookManagementName
          :title="bookTitle"
          :pending="pending"
          @rename="emit('rename')"
        />
        <div class="book-management-layout">
          <nav class="book-management-nav" :aria-label="t('manageStructure')">
            <div
              v-for="group in groups"
              :key="group.id"
              class="book-management-nav-group"
            >
              <span class="book-management-nav-group-title">{{
                group.label
              }}</span>
              <button
                v-for="section in group.sections"
                :key="section.id"
                class="book-management-nav-item"
                type="button"
                :aria-current="section.id === current?.id || undefined"
                @click="select(section.id)"
              >
                <AppIcon
                  :name="sectionIcon(section)"
                  :size="15"
                  class="book-management-nav-icon"
                />
                <span class="book-management-nav-label">{{
                  section.label
                }}</span>
                <span
                  v-if="section.badge !== undefined && section.badge !== ''"
                  class="book-management-nav-badge"
                >
                  {{ section.badge }}
                </span>
              </button>
            </div>
          </nav>
          <section
            v-if="current"
            class="book-management-section"
            :aria-labelledby="sectionId"
          >
            <header class="book-management-section-header">
              <div>
                <h3 :id="sectionId">{{ current.title ?? current.label }}</h3>
                <p v-if="current.description">{{ current.description }}</p>
              </div>
              <div
                v-if="showsExperience && experience"
                class="book-management-section-actions"
              >
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="experience.busy.value"
                  @click="
                    experience.transfer.value = {
                      mode: 'load',
                      from: 'experience'
                    }
                  "
                >
                  {{ revisionT("load") }}
                </button>
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="
                    experience.busy.value ||
                    (!experience.records.value.length &&
                      !experience.draft.value.trim())
                  "
                  @click="
                    experience.transfer.value = {
                      mode: 'share',
                      from: 'experience'
                    }
                  "
                >
                  {{ revisionT("share") }}
                </button>
                <button
                  type="button"
                  class="dialog-secondary-button"
                  :disabled="experience.busy.value"
                  @click="experience.openRecords()"
                >
                  {{
                    revisionT("records", {
                      count: experience.records.value.length
                    })
                  }}
                </button>
              </div>
              <div
                v-else-if="$slots.actions"
                class="book-management-section-actions"
              >
                <slot name="actions" />
              </div>
            </header>
            <div
              v-if="showsExperience && experience"
              class="book-management-content is-experience"
            >
              <ManualRevisionExperiencePanel
                v-model="experience.draft.value"
                :disabled="experience.busy.value"
              />
            </div>
            <!-- Kept mounted: the host still owns any unsaved edits in it. -->
            <div
              v-show="!showsExperience"
              ref="content"
              class="book-management-content"
            >
              <slot />
            </div>
          </section>
        </div>
        <footer
          v-if="showsExperience && experience"
          class="dialog-actions book-management-footer"
        >
          <span v-if="experience.dirty.value" class="experience-dirty-dot">{{
            revisionT("unsaved")
          }}</span>
          <button
            type="button"
            class="dialog-primary-button"
            :disabled="experience.busy.value || !experience.dirty.value"
            @click="experience.save()"
          >
            {{ revisionT("save") }}
          </button>
        </footer>
        <footer
          v-else-if="$slots.footer"
          class="dialog-actions book-management-footer"
        >
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </Teleport>
  <ManualRevisionTransferDialog
    v-if="
      open &&
      experience?.active.value &&
      experience.book.value &&
      experience.transfer.value
    "
    :request="experience.transfer.value"
    :book="experience.book.value"
    :experience="experience.draft.value"
    :experience-dirty="experience.dirty.value"
    :record-ids="experience.records.value.map(({ id }) => id)"
    :existing-record-count="experience.records.value.length"
    :save-experience="experience.save"
    :append-experience="experience.append"
    :replace-experience="experience.replace"
    @close="experience.transfer.value = null"
  />
</template>

<style src="./book-management.css"></style>

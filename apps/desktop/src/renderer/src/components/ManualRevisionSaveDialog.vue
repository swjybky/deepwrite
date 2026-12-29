<script lang="ts">
import { computed, defineComponent, h, ref, watch, type PropType } from "vue";
import {
  MANUAL_REVISION_OVERALL_NOTE_LIMIT,
  MANUAL_REVISION_REASON_LIMIT,
  type ManualRevisionChange
} from "@deepwrite/contracts/renderer";
import {
  computeInlineCharDiff,
  computeManualRevisionStats
} from "@deepwrite/shared";
import { createScopedTranslator } from "../i18n";
import { trapFocus } from "../composables/useDialogKeyboard";
import type { ManualRevisionSaveDraft } from "../composables/useManualRevisionSession";
import AppIcon from "./AppIcon.vue";
import "./manual-revisions.css";

const t = createScopedTranslator("components.manualRevisions");
type Patch = Partial<Pick<ManualRevisionChange, "reason" | "included">>;

export const ManualRevisionChangeCard = defineComponent({
  props: {
    change: { type: Object as PropType<ManualRevisionChange>, required: true },
    index: { type: Number, required: true },
    disabled: Boolean
  },
  emits: { patch: (_patch: Patch) => true },
  setup(props, { emit }) {
    const runs = computed(() => {
      const { before, after, kind } = props.change;
      return kind === "replace" &&
        !before.includes("\n\n") &&
        !after.includes("\n\n")
        ? computeInlineCharDiff(before, after)
        : [];
    });
    const reason = ref(props.change.reason);
    const syncedReason = ref(props.change.reason);
    watch(
      () => props.change.reason,
      (value) => {
        if (reason.value === syncedReason.value || value === reason.value) {
          reason.value = value;
        }
        syncedReason.value = value;
      }
    );
    function row(side: "before" | "after") {
      const text = props.change[side];
      if (!text) return null;
      const before = side === "before";
      const parts = runs.value.filter(
        (run) => run.type !== (before ? "addition" : "deletion")
      );
      return h("div", { class: "revision-diff-row is-" + side }, [
        h("span", { class: "revision-diff-label" }, t(side)),
        h(
          "span",
          { class: "manual-diff-text" },
          parts.length
            ? parts.map((run) =>
                run.type === "context"
                  ? run.text
                  : h(
                      "span",
                      { class: before ? "tok-del" : "tok-add" },
                      run.text
                    )
              )
            : text
        )
      ]);
    }
    return () => {
      const c = props.change;
      return h(
        "article",
        { class: ["revision-card", { "is-excluded": !c.included }] },
        [
          h("div", { class: "revision-card-header" }, [
            h("label", { class: "revision-card-check" }, [
              h("input", {
                type: "checkbox",
                checked: c.included,
                disabled: props.disabled,
                onChange: (event: Event) =>
                  emit("patch", {
                    included: (event.target as HTMLInputElement).checked
                  })
              }),
              "#" + props.index,
              h(
                "span",
                { class: "revision-badge" },
                t(c.kind === "delete" ? "deleteLine" : c.kind, {
                  line: c.afterStart || c.beforeStart
                })
              )
            ]),
            c.possibleNoise &&
              h("span", { class: "revision-badge is-noise" }, t("noise"))
          ]),
          h("div", { class: "revision-card-body" }, [
            c.contextBefore &&
              h("div", { class: "revision-context" }, c.contextBefore),
            h("div", { class: "revision-diff-block" }, [
              row("before"),
              row("after")
            ]),
            c.contextAfter &&
              h("div", { class: "revision-context" }, c.contextAfter),
            h("input", {
              class: "revision-reason-input",
              type: "text",
              placeholder: t("reason"),
              "aria-label": t("reason"),
              maxlength: MANUAL_REVISION_REASON_LIMIT,
              disabled: props.disabled,
              value: reason.value,
              onInput: (event: Event) => {
                reason.value = (event.target as HTMLInputElement).value;
              },
              onChange: () => emit("patch", { reason: reason.value })
            })
          ])
        ]
      );
    };
  }
});
</script>

<script setup lang="ts">
const props = defineProps<{
  open: boolean;
  documentTitle: string;
  changes: readonly ManualRevisionChange[];
  busy?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  confirm: [draft: ManualRevisionSaveDraft, andDistill: boolean];
}>();
const dialog = ref<HTMLElement | null>(null);
const title = ref("");
const note = ref("");
const draftChanges = ref<ManualRevisionChange[]>([]);
const page = ref(0);
const pageSize = 20;
const visible = computed(() =>
  draftChanges.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
);
const stats = computed(() => computeManualRevisionStats(draftChanges.value));
const noise = computed(() => draftChanges.value.filter((c) => c.possibleNoise));
const exclude = computed(() => noise.value.some((c) => c.included));
const disabled = computed(
  () => props.busy || !title.value.trim() || !stats.value.includedCount
);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    title.value = t("defaultTitle", {
      title: props.documentTitle,
      count: props.changes.length
    }).slice(0, 120);
    note.value = "";
    draftChanges.value = props.changes.map((change) => ({ ...change }));
    page.value = 0;
  },
  { immediate: true }
);
function toggleNoise() {
  const included = !exclude.value;
  for (const change of noise.value) change.included = included;
}
function close() {
  if (!props.busy) emit("close");
}
function confirm(andDistill: boolean) {
  if (disabled.value) return;
  emit(
    "confirm",
    {
      title: title.value.trim(),
      overallNote: note.value,
      changes: draftChanges.value.map((change) => ({ ...change }))
    },
    andDistill
  );
}
</script>
<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="dialog-backdrop manual-revision-backdrop"
      @mousedown.self="close"
      @keydown.esc.stop.prevent="close"
      @keydown.tab="trapFocus($event, dialog)"
    >
      <section
        ref="dialog"
        class="workspace-dialog manual-revision-dialog is-save"
        role="dialog"
        aria-modal="true"
        :aria-label="t('saveTitle')"
      >
        <header>
          <h2>{{ t("saveTitle") }}</h2>
          <button
            type="button"
            class="dialog-close"
            :disabled="busy"
            :aria-label="t('close')"
            @click="close"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <div class="dialog-content">
          <div class="save-meta-grid">
            <label class="field-group"
              ><span>{{ t("title") }}</span
              ><input
                v-model="title"
                class="field-input"
                maxlength="120"
                :disabled="busy"
                @vue:mounted="$event.el?.focus()"
            /></label>
            <label class="field-group"
              ><span>{{ t("note") }}</span
              ><input
                v-model="note"
                class="field-input"
                :maxlength="MANUAL_REVISION_OVERALL_NOTE_LIMIT"
                :placeholder="t('optional')"
                :disabled="busy"
            /></label>
          </div>
          <div class="save-changes-toolbar">
            <span>{{
              t("reviewStats", {
                count: stats.changeCount,
                selected: stats.includedCount,
                added: stats.addedChars,
                deleted: stats.deletedChars
              })
            }}</span>
            <button
              v-if="noise.length"
              type="button"
              class="inline-mini-btn"
              :disabled="busy"
              @click="toggleNoise"
            >
              {{
                t(exclude ? "excludeNoise" : "includeNoise", {
                  count: noise.length
                })
              }}
            </button>
          </div>
          <ManualRevisionChangeCard
            v-for="(change, i) in visible"
            :key="change.id"
            :change="change"
            :index="page * pageSize + i + 1"
            :disabled="busy"
            @patch="Object.assign(change, $event)"
          />
          <div v-if="draftChanges.length > pageSize" class="manual-pagination">
            <button
              type="button"
              class="inline-mini-btn"
              :disabled="page === 0"
              @click="page--"
            >
              {{ t("previous") }}
            </button>
            {{ page + 1 }} / {{ Math.ceil(draftChanges.length / pageSize) }}
            <button
              type="button"
              class="inline-mini-btn"
              :disabled="(page + 1) * pageSize >= draftChanges.length"
              @click="page++"
            >
              {{ t("next") }}
            </button>
          </div>
        </div>
        <footer class="dialog-actions">
          <button
            type="button"
            class="dialog-secondary-button"
            :disabled="busy"
            @click="close"
          >
            {{ t("cancel") }}
          </button>
          <button
            type="button"
            class="dialog-secondary-button"
            :disabled="disabled"
            @click="confirm(false)"
          >
            {{ t("saveOnly") }}
          </button>
          <button
            type="button"
            class="dialog-primary-button is-accent"
            :disabled="disabled"
            @click="confirm(true)"
          >
            {{ t("saveDistill") }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

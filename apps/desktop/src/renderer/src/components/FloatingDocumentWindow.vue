<script setup lang="ts">
import { useSourceImageTransfer } from "../composables/useSourceImageTransfer";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  type CSSProperties
} from "vue";
import type { TextViewMode } from "@deepwrite/contracts";
import { createScopedTranslator, locale } from "../i18n";
import {
  provideBookImageContext,
  useBookImageResolver
} from "../composables/bookImageContext";
import {
  clampFloatingRect,
  resizeFloatingRect,
  type FloatingDocumentRect,
  type FloatingDocumentWindow as FloatingDocumentWindowState,
  type FloatingResizeEdge,
  type FloatingViewportSize
} from "../composables/floatingDocuments";
import { useEditorComposition } from "../composables/useEditorComposition";
import {
  canCloseFloatingDocument,
  type FloatingCloseGuard,
  type FloatingDocumentInitialSeed
} from "../composables/useFloatingDocuments";
import {
  useFloatingDocumentSession,
  type FloatingCatalogHostPort,
  type FloatingLongHostPort,
  type FloatingMysteryHostPort
} from "../composables/useFloatingDocumentSession";
import {
  countNonWhitespaceCharacters,
  createBoundedTextHistory,
  type TextHistoryRestoreResult,
  type TextSelectionRange
} from "../utils/boundedTextHistory";
import {
  applyMarkdownSourceEdit,
  type MarkdownSourceEdit
} from "../utils/bookImageInsertion";
import { countDocumentCharacters } from "../utils/bookImageText";
import { richMarkdownEditorAt } from "../utils/richMarkdownBridge";
import { revealTextareaOffset } from "../utils/textareaMirror";
import AppIcon from "./AppIcon.vue";
import EditableMarkdownPreview from "./EditableMarkdownPreview.vue";

const t = createScopedTranslator("components.floatingDocument");

const props = defineProps<{
  window: FloatingDocumentWindowState;
  autoSaveEnabled: boolean;
  highlighted: boolean;
  initialSeed?: FloatingDocumentInitialSeed | undefined;
  consumeInitialSeed?:
    ((key: string) => FloatingDocumentInitialSeed | undefined) | undefined;
  catalogHost: FloatingCatalogHostPort;
  longHost: FloatingLongHostPort;
  mysteryHost: FloatingMysteryHostPort;
  registerFlushHandler?:
    ((key: string, handler: FloatingCloseGuard) => () => void) | undefined;
}>();

const emit = defineEmits<{
  focus: [];
  close: [];
  updateRect: [rect: FloatingDocumentRect];
}>();

const bookImageContext = provideBookImageContext(() => {
  const source = props.window.source;
  if (source.kind === "long") {
    return { book: { projectType: "long", projectId: source.bookId } };
  }
  if (source.kind === "mystery") {
    return { book: { projectType: "mystery", projectId: source.bookId } };
  }
  const doc = props.catalogHost.getDocument(source.documentId);
  return doc?.domain === "creation" && doc.workspaceType && doc.workspaceId
    ? {
        book: {
          projectType: doc.workspaceType,
          projectId: doc.workspaceId
        }
      }
    : undefined;
});

const resolveImage = useBookImageResolver(bookImageContext);
const transferImage = useSourceImageTransfer({
  context: () => bookImageContext.value,
  documentKey: () => props.window.key,
  content: () => session.content.value,
  applyEdit: applyPreviewEdit
});

const editorInput = ref<HTMLTextAreaElement | null>(null);
const previewHost = ref<HTMLElement | null>(null);
const viewMode = ref<TextViewMode>("edit");
const closing = ref(false);
const textHistory = createBoundedTextHistory();
let pendingEditorInput: {
  selectionBefore: TextSelectionRange;
  inputType: string;
  timestamp: number;
} | null = null;

function resetEditorHistory(): void {
  pendingEditorInput = null;
  textHistory.clear();
}

const editorComposition = useEditorComposition({
  onChange(composing) {
    session.handleCompositionChange(composing);
  }
});

const resolvedInitialSeed =
  props.consumeInitialSeed?.(props.window.key) ?? props.initialSeed;

const session = useFloatingDocumentSession({
  window: () => props.window,
  autoSaveEnabled: () => props.autoSaveEnabled,
  initialSeed: resolvedInitialSeed,
  catalogHost: props.catalogHost,
  longHost: props.longHost,
  mysteryHost: props.mysteryHost,
  isComposing: () => editorComposition.isComposing.value,
  onExternalContentReplaced: resetEditorHistory
});

let unregisterFlush: (() => void) | undefined;

onMounted(() => {
  unregisterFlush = props.registerFlushHandler?.(props.window.key, session);
});

const characterCount = computed(() =>
  bookImageContext.value
    ? countDocumentCharacters(session.content.value)
    : countNonWhitespaceCharacters(session.content.value)
);

type FloatingFooterStatusKind = "readonly" | "saving" | "unsaved" | "saved";

interface FloatingFooterStatus {
  kind: FloatingFooterStatusKind;
  label: string;
}

const footerStatus = computed<FloatingFooterStatus>(() => {
  if (session.effectiveReadOnly.value) {
    return { kind: "readonly", label: t("readOnly") };
  }
  if (session.isSaving.value) {
    return { kind: "saving", label: t("saving") };
  }
  if (session.isDirty.value) {
    return {
      kind: "unsaved",
      label: props.autoSaveEnabled ? t("unsaved") : t("unsavedManual")
    };
  }
  return {
    kind: "saved",
    label: props.autoSaveEnabled ? t("autoSaveSaved") : t("manualSaved")
  };
});

const windowStyle = computed<CSSProperties>(() => ({
  left: `${props.window.rect.x}px`,
  top: `${props.window.rect.y}px`,
  width: `${props.window.rect.width}px`,
  height: `${props.window.rect.height}px`,
  zIndex: props.window.zIndex
}));

function currentViewport(): FloatingViewportSize {
  if (typeof window === "undefined") return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

function getEditorSelection(
  fallback = session.content.value.length
): TextSelectionRange {
  const preview = richMarkdownEditorAt(previewHost.value);
  if (preview) return preview.selection();
  const input = editorInput.value;
  return {
    start: input?.selectionStart ?? fallback,
    end: input?.selectionEnd ?? fallback
  };
}

function handleEditorBeforeInput(event: InputEvent): void {
  if (
    session.effectiveReadOnly.value ||
    editorComposition.isComposingInput(event)
  ) {
    return;
  }
  if (event.inputType === "historyUndo") {
    event.preventDefault();
    pendingEditorInput = null;
    undo();
    return;
  }
  if (event.inputType === "historyRedo") {
    event.preventDefault();
    pendingEditorInput = null;
    redo();
    return;
  }
  const input = event.currentTarget as HTMLTextAreaElement;
  pendingEditorInput = {
    selectionBefore: {
      start: input.selectionStart ?? session.content.value.length,
      end: input.selectionEnd ?? session.content.value.length
    },
    inputType: event.inputType,
    timestamp: event.timeStamp
  };
}

function handleEditorInput(event: Event): void {
  if (
    session.effectiveReadOnly.value ||
    editorComposition.isComposingInput(event)
  ) {
    return;
  }
  const input = event.currentTarget as HTMLTextAreaElement;
  const beforeContent = session.content.value;
  const afterContent = input.value;
  const selectionAfter = {
    start: input.selectionStart ?? afterContent.length,
    end: input.selectionEnd ?? afterContent.length
  };
  const pending = pendingEditorInput;
  pendingEditorInput = null;
  textHistory.recordInput({
    beforeContent,
    afterContent,
    selectionBefore: pending?.selectionBefore ?? selectionAfter,
    selectionAfter,
    inputType:
      pending?.inputType ??
      (event instanceof InputEvent ? event.inputType : ""),
    timestamp: pending?.timestamp ?? event.timeStamp
  });
  session.applyContentUpdate(afterContent);
}

function handleEditorCompositionStart(event: CompositionEvent): void {
  if (session.effectiveReadOnly.value) return;
  const input = event.currentTarget as HTMLTextAreaElement;
  pendingEditorInput = {
    selectionBefore: { start: input.selectionStart, end: input.selectionEnd },
    inputType: "",
    timestamp: event.timeStamp
  };
  editorComposition.start();
}

function handleEditorCompositionEnd(event: CompositionEvent): void {
  editorComposition.finish(() => handleEditorInput(event));
}

function applyPreviewEdit(edit: MarkdownSourceEdit): void {
  if (session.effectiveReadOnly.value) return;
  const beforeContent = session.content.value;
  const nextContent = applyMarkdownSourceEdit(beforeContent, edit);
  if (edit.input) {
    textHistory.recordInput({
      beforeContent,
      afterContent: nextContent,
      ...edit.input
    });
  } else {
    textHistory.recordChange({
      beforeContent,
      afterContent: nextContent,
      selectionBefore: getEditorSelection(),
      selectionAfter: {
        start: edit.start + edit.text.length,
        end: edit.start + edit.text.length
      }
    });
  }
  session.applyContentUpdate(nextContent);
}

function handlePreviewCompositionChange(composing: boolean): void {
  if (composing) editorComposition.start();
  else editorComposition.finish(() => {});
}

async function restoreEditorHistory(
  result: TextHistoryRestoreResult
): Promise<void> {
  const inPreview = viewMode.value === "preview";
  session.applyContentUpdate(result.content);
  await nextTick();
  if (inPreview) {
    richMarkdownEditorAt(previewHost.value)?.select(result.start, result.end);
    return;
  }
  const input = editorInput.value;
  if (!input) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(result.start, result.end, "forward");
  revealTextareaOffset(input, result.start);
}

function undo(): void {
  if (session.effectiveReadOnly.value || !textHistory.canUndo) return;
  pendingEditorInput = null;
  const result = textHistory.undo(session.content.value);
  if (result) void restoreEditorHistory(result);
}

function redo(): void {
  if (session.effectiveReadOnly.value || !textHistory.canRedo) return;
  pendingEditorInput = null;
  const result = textHistory.redo(session.content.value);
  if (result) void restoreEditorHistory(result);
}

function handleEditorKeydown(event: KeyboardEvent): void {
  if (event.isComposing || editorComposition.isComposing.value) return;
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "s") {
    event.preventDefault();
    session.saveNow();
    return;
  }
  if (key === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (!event.metaKey && event.ctrlKey && !event.shiftKey && key === "y") {
    event.preventDefault();
    redo();
  }
}

async function requestClose(): Promise<void> {
  if (closing.value) return;
  closing.value = true;
  try {
    const result = await session.flushBeforeClose();
    if (canCloseFloatingDocument(result) && !session.hasPendingChanges())
      emit("close");
  } finally {
    closing.value = false;
  }
}

interface PointerDragSession {
  kind: "drag";
  pointerId: number;
  startX: number;
  startY: number;
  startRect: FloatingDocumentRect;
  captureTarget: HTMLElement | null;
}

interface PointerResizeSession {
  kind: "resize";
  pointerId: number;
  edge: FloatingResizeEdge;
  startX: number;
  startY: number;
  startRect: FloatingDocumentRect;
  captureTarget: HTMLElement | null;
}

const activePointerSession = ref<
  PointerDragSession | PointerResizeSession | null
>(null);
let previousUserSelect = "";
let previousCursor = "";

const resizeEdges: Array<{
  edge: FloatingResizeEdge;
  labelKey:
    | "resizeEdgeN"
    | "resizeEdgeS"
    | "resizeEdgeE"
    | "resizeEdgeW"
    | "resizeEdgeNE"
    | "resizeEdgeNW"
    | "resizeEdgeSE"
    | "resizeEdgeSW";
}> = [
  { edge: "n", labelKey: "resizeEdgeN" },
  { edge: "s", labelKey: "resizeEdgeS" },
  { edge: "e", labelKey: "resizeEdgeE" },
  { edge: "w", labelKey: "resizeEdgeW" },
  { edge: "ne", labelKey: "resizeEdgeNE" },
  { edge: "nw", labelKey: "resizeEdgeNW" },
  { edge: "se", labelKey: "resizeEdgeSE" },
  { edge: "sw", labelKey: "resizeEdgeSW" }
];

function cursorForEdge(edge: FloatingResizeEdge): string {
  switch (edge) {
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    case "nw":
    case "se":
      return "nwse-resize";
  }
}

function handlePointerMove(event: PointerEvent): void {
  const active = activePointerSession.value;
  if (!active || event.pointerId !== active.pointerId) return;
  const dx = event.clientX - active.startX;
  const dy = event.clientY - active.startY;
  const viewport = currentViewport();
  if (active.kind === "drag") {
    emit(
      "updateRect",
      clampFloatingRect(
        {
          ...active.startRect,
          x: active.startRect.x + dx,
          y: active.startRect.y + dy
        },
        viewport
      )
    );
    return;
  }
  emit(
    "updateRect",
    resizeFloatingRect(active.startRect, active.edge, dx, dy, viewport)
  );
}

function stopPointerSession(): void {
  const active = activePointerSession.value;
  if (!active) return;
  activePointerSession.value = null;
  if (typeof window !== "undefined") {
    window.removeEventListener("pointermove", handlePointerMove);
    window.removeEventListener("pointerup", stopPointerSession);
    window.removeEventListener("pointercancel", stopPointerSession);
  }
  try {
    if (active.captureTarget?.hasPointerCapture?.(active.pointerId)) {
      active.captureTarget.releasePointerCapture(active.pointerId);
    }
  } catch {
    // Ignore release errors when the pointer is already detached.
  }
  if (typeof document !== "undefined") {
    document.body.style.userSelect = previousUserSelect;
    document.body.style.cursor = previousCursor;
  }
}

function beginPointerSession(
  nextSession: PointerDragSession | PointerResizeSession,
  cursor: string
): void {
  stopPointerSession();
  activePointerSession.value = nextSession;
  try {
    nextSession.captureTarget?.setPointerCapture?.(nextSession.pointerId);
  } catch {
    // Fallback to window listeners if capture is unsupported (e.g. synthetic events).
  }
  if (typeof document !== "undefined") {
    previousUserSelect = document.body.style.userSelect;
    previousCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = cursor;
  }
  if (typeof window !== "undefined") {
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopPointerSession);
    window.addEventListener("pointercancel", stopPointerSession);
  }
}

function startDrag(event: PointerEvent): void {
  if (event.button !== 0) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("button, input, textarea, a, [role='tab'], [role='button']")
  ) {
    return;
  }
  event.preventDefault();
  emit("focus");
  const captureTarget =
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  beginPointerSession(
    {
      kind: "drag",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: { ...props.window.rect },
      captureTarget
    },
    "grabbing"
  );
}

function startResize(edge: FloatingResizeEdge, event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  emit("focus");
  const captureTarget =
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  beginPointerSession(
    {
      kind: "resize",
      pointerId: event.pointerId,
      edge,
      startX: event.clientX,
      startY: event.clientY,
      startRect: { ...props.window.rect },
      captureTarget
    },
    cursorForEdge(edge)
  );
}

onBeforeUnmount(() => {
  unregisterFlush?.();
  unregisterFlush = undefined;
  stopPointerSession();
  editorComposition.reset();
});
</script>

<template>
  <section
    class="floating-document-window"
    :class="{
      'is-highlighted': highlighted,
      'is-readonly': session.effectiveReadOnly.value,
      'is-dragging': activePointerSession?.kind === 'drag',
      'is-resizing': activePointerSession?.kind === 'resize'
    }"
    :style="windowStyle"
    role="region"
    :aria-label="t('windowRegionLabel', { title: session.displayTitle.value })"
    @pointerdown="emit('focus')"
  >
    <div
      v-for="item in resizeEdges"
      :key="item.edge"
      class="floating-resize-edge"
      :class="`is-${item.edge}`"
      :aria-label="t(item.labelKey)"
      @pointerdown="startResize(item.edge, $event)"
    />

    <header
      class="floating-window-header"
      @pointerdown="startDrag"
      @dblclick="emit('focus')"
    >
      <span class="floating-window-icon" aria-hidden="true">
        <AppIcon name="float-window" :size="15" />
      </span>
      <div class="floating-window-heading">
        <strong
          class="floating-window-title"
          :title="session.displayTitle.value"
        >
          {{ session.displayTitle.value }}
        </strong>
        <span
          v-if="session.displaySubtitle.value"
          class="floating-window-subtitle"
          :title="session.displaySubtitle.value"
        >
          {{ session.displaySubtitle.value }}
        </span>
      </div>
      <div
        class="floating-view-tabs"
        role="tablist"
        :aria-label="t('viewModeLabel')"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="viewMode === 'edit'"
          :class="{ 'is-active': viewMode === 'edit' }"
          @click="viewMode = 'edit'"
        >
          {{ t("edit") }}
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="viewMode === 'preview'"
          :class="{ 'is-active': viewMode === 'preview' }"
          @click="viewMode = 'preview'"
        >
          {{ t("preview") }}
        </button>
      </div>
      <button
        type="button"
        class="floating-window-close"
        :aria-label="t('closeWindow')"
        :title="t('closeWindow')"
        :disabled="closing"
        @click="void requestClose()"
      >
        <AppIcon name="close" :size="15" />
      </button>
    </header>

    <div class="floating-window-body">
      <div
        v-if="session.loading.value && !session.loaded.value"
        class="floating-window-placeholder"
      >
        <span>{{ t("loading") }}</span>
      </div>
      <div
        v-else-if="session.loadError.value && !session.loaded.value"
        class="floating-window-placeholder is-error"
        role="status"
      >
        <strong>{{ t("loadFailed") }}</strong>
        <span>{{ session.loadError.value }}</span>
        <button
          type="button"
          class="floating-window-retry"
          @click="void session.reload()"
        >
          {{ t("retry") }}
        </button>
      </div>
      <textarea
        v-else-if="viewMode === 'edit'"
        ref="editorInput"
        :value="
          editorComposition.valueForRender(session.content.value, editorInput)
        "
        class="floating-window-editor"
        :readonly="session.effectiveReadOnly.value"
        :aria-label="
          t('editorAriaLabel', { title: session.displayTitle.value })
        "
        spellcheck="false"
        @paste="transferImage"
        @dragover="transferImage"
        @drop="transferImage"
        @beforeinput="handleEditorBeforeInput"
        @input="handleEditorInput"
        @compositionstart="handleEditorCompositionStart"
        @compositionend="handleEditorCompositionEnd"
        @keydown="handleEditorKeydown"
      />
      <article v-else ref="previewHost" class="floating-window-preview">
        <EditableMarkdownPreview
          :content="session.content.value"
          :document-key="props.window.key"
          :editable="!session.effectiveReadOnly.value"
          :resolve-image="resolveImage"
          :empty-text="t('emptyPreview')"
          @edit="applyPreviewEdit"
          @keydown="handleEditorKeydown"
          @composition-change="handlePreviewCompositionChange"
          @undo="undo"
          @redo="redo"
        />
      </article>
    </div>

    <footer class="floating-window-footer">
      <div class="floating-window-footer-meta">
        <span class="floating-window-count">
          {{
            t("characters", { count: characterCount.toLocaleString(locale) })
          }}
        </span>
        <span class="floating-window-footer-sep" aria-hidden="true">·</span>
        <span
          class="floating-window-save-status"
          :class="`is-${footerStatus.kind}`"
          :title="footerStatus.label"
          role="status"
          aria-live="polite"
        >
          {{ footerStatus.label }}
        </span>
      </div>
      <button
        v-if="!autoSaveEnabled && !session.effectiveReadOnly.value"
        type="button"
        class="floating-window-save"
        :title="t('saveNowTitle')"
        :disabled="session.isSaving.value || !session.isDirty.value"
        @mousedown.prevent
        @click="session.saveNow()"
      >
        <AppIcon name="save" :size="13" />
        {{ session.isSaving.value ? t("saving") : t("saveNow") }}
      </button>
      <span
        class="floating-window-resize-grip"
        :title="t('resizeHandleLabel')"
        aria-hidden="true"
      />
    </footer>
  </section>
</template>

<style scoped>
.floating-document-window {
  position: fixed;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: hidden;
  border: 1px solid var(--theme-line);
  border-radius: 14px;
  background: var(--surface-main);
  color: var(--text-primary);
  font-family: var(--ui-font);
  box-shadow:
    0 18px 46px color-mix(in srgb, #000 18%, transparent),
    0 4px 12px color-mix(in srgb, #000 10%, transparent);
  transition:
    border-color 180ms ease,
    box-shadow 180ms ease;
  -webkit-app-region: no-drag;
}

:global(html[data-theme="dark"]) .floating-document-window {
  box-shadow:
    0 22px 54px color-mix(in srgb, #000 48%, transparent),
    0 4px 14px color-mix(in srgb, #000 32%, transparent);
}

.floating-document-window.is-highlighted {
  border-color: var(--accent);
  box-shadow:
    0 0 0 3px var(--accent-soft),
    0 18px 46px color-mix(in srgb, #000 22%, transparent);
}

.floating-document-window.is-readonly {
  background: var(--surface-raised);
}

.floating-window-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 44px;
  padding: 6px 10px 6px 12px;
  border-bottom: 1px solid var(--theme-line-soft);
  background: var(--surface-muted);
  cursor: grab;
  user-select: none;
}

.floating-document-window.is-dragging .floating-window-header {
  cursor: grabbing;
}

.floating-window-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--surface-main);
  color: var(--accent);
  border: 1px solid var(--theme-line-soft);
}

.floating-window-heading {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  gap: 1px;
}

.floating-window-title {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 0.857143rem;
  font-weight: 600;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.floating-window-subtitle {
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 0.678571rem;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.floating-view-tabs {
  display: flex;
  flex: none;
  align-items: center;
  padding: 2px;
  border-radius: 7px;
  background: var(--surface-hover);
}

.floating-view-tabs button {
  height: 23px;
  padding: 0 8px;
  border-radius: 5px;
  background: transparent;
  color: var(--text-tertiary);
  font-size: 0.678571rem;
  white-space: nowrap;
  cursor: pointer;
}

.floating-view-tabs button.is-active {
  background: var(--surface-main);
  color: var(--text-primary);
  box-shadow: 0 1px 2px rgba(24, 26, 28, 0.08);
}

.floating-window-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.floating-window-close:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.floating-window-close:focus-visible,
.floating-view-tabs button:focus-visible,
.floating-window-save:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.floating-window-body {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.floating-window-editor,
.floating-window-preview {
  width: 100%;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  padding: 14px 18px 28px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--editor-font);
  font-size: var(--editor-font-size, 15px);
  line-height: 1.9;
  letter-spacing: 0.02em;
  scrollbar-width: thin;
}

.floating-window-editor {
  resize: none;
  white-space: pre-wrap;
}

.floating-window-editor[readonly] {
  color: var(--text-secondary);
}

.floating-window-preview :deep(.markdown-content) {
  white-space: normal;
}

.floating-window-placeholder {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  flex: 1 1 auto;
  padding: 24px;
  color: var(--text-tertiary);
  font-size: 0.857143rem;
  text-align: center;
}

.floating-window-placeholder.is-error strong {
  color: var(--danger-text);
}

:global(html[data-theme="dark"]) .floating-window-placeholder.is-error strong {
  color: color-mix(in srgb, #f2b5ae 82%, var(--text-primary));
}

.floating-window-retry {
  margin-top: 4px;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--theme-line);
  border-radius: 7px;
  background: var(--surface-raised);
  color: var(--text-primary);
  cursor: pointer;
}

.floating-window-footer {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 36px;
  padding: 4px 18px 4px 13px;
  border-top: 1px solid var(--theme-line-soft);
  background: var(--surface-muted);
  color: var(--text-tertiary);
  font-size: 0.678571rem;
}

.floating-window-footer-meta {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  gap: 6px;
}

.floating-window-count,
.floating-window-footer-sep {
  flex: none;
  white-space: nowrap;
}

.floating-window-save-status {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 140ms ease;
}

.floating-window-save-status.is-readonly {
  color: var(--text-secondary);
}

.floating-window-save-status.is-unsaved {
  color: var(--warning);
}

.floating-window-save-status.is-saving {
  color: var(--accent);
}

.floating-window-save {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 6px;
  background: var(--neutral-solid);
  color: var(--accent-contrast, #ffffff);
  font-size: 0.714286rem;
  cursor: pointer;
}

.floating-window-save:disabled {
  background: var(--surface-selected);
  color: var(--text-tertiary);
  cursor: default;
}

.floating-window-resize-grip {
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 10px;
  height: 10px;
  pointer-events: none;
  background:
    linear-gradient(
        135deg,
        transparent 52%,
        var(--text-tertiary) 52%,
        var(--text-tertiary) 62%,
        transparent 62%
      )
      no-repeat,
    linear-gradient(
        135deg,
        transparent 74%,
        var(--text-tertiary) 74%,
        var(--text-tertiary) 84%,
        transparent 84%
      )
      no-repeat;
  opacity: 0.65;
}

.floating-resize-edge {
  position: absolute;
  z-index: 4;
}

.floating-resize-edge.is-n {
  top: 0;
  left: 10px;
  right: 10px;
  height: 5px;
  cursor: ns-resize;
}

.floating-resize-edge.is-s {
  bottom: 0;
  left: 10px;
  right: 12px;
  height: 5px;
  cursor: ns-resize;
}

.floating-resize-edge.is-e {
  top: 10px;
  bottom: 12px;
  right: 0;
  width: 5px;
  cursor: ew-resize;
}

.floating-resize-edge.is-w {
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 5px;
  cursor: ew-resize;
}

.floating-resize-edge.is-ne {
  top: 0;
  right: 0;
  width: 12px;
  height: 12px;
  z-index: 5;
  cursor: nesw-resize;
}

.floating-resize-edge.is-nw {
  top: 0;
  left: 0;
  width: 12px;
  height: 12px;
  z-index: 5;
  cursor: nwse-resize;
}

.floating-resize-edge.is-se {
  bottom: 0;
  right: 0;
  width: 14px;
  height: 14px;
  z-index: 5;
  cursor: nwse-resize;
}

.floating-resize-edge.is-sw {
  bottom: 0;
  left: 0;
  width: 12px;
  height: 12px;
  z-index: 5;
  cursor: nesw-resize;
}
</style>

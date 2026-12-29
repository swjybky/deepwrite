<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from "vue";
import { buildEditorSearchHighlightSegments } from "../utils/editorSearchHighlight";
import { textareaTypographyStyle } from "../utils/textareaMirror";

const props = defineProps<{
  content: string;
  matches: readonly { start: number; end: number }[];
  activeIndex: number;
  visible: boolean;
  readingRange?: { start: number; end: number } | undefined;
}>();

const rootElement = ref<HTMLElement | null>(null);
const overlayStyle = ref<Record<string, string>>({});
const contentStyle = ref<Record<string, string>>({});
const segments = computed(() =>
  props.visible && props.matches.length > 0
    ? buildEditorSearchHighlightSegments(
        props.content,
        props.matches,
        props.activeIndex
      )
    : []
);
const isActive = computed(() =>
  Boolean(props.readingRange || segments.value.length)
);

let editor: HTMLTextAreaElement | null = null;
let resizeObserver: ResizeObserver | null = null;
let cachedTypographyStyle: Record<string, string> = {};

function syncOverlayLayout(refreshTypography: boolean): void {
  if (!editor || !isActive.value) return;
  if (refreshTypography) {
    cachedTypographyStyle = textareaTypographyStyle(
      globalThis.getComputedStyle(editor)
    );
  }
  overlayStyle.value = {
    top: `${editor.offsetTop + editor.clientTop}px`,
    left: `${editor.offsetLeft + editor.clientLeft}px`,
    width: `${editor.clientWidth}px`,
    height: `${editor.clientHeight}px`
  };
  contentStyle.value = {
    ...cachedTypographyStyle,
    width: `${editor.scrollWidth}px`,
    minHeight: `${editor.scrollHeight}px`,
    transform: `translate(${-editor.scrollLeft}px, ${-editor.scrollTop}px)`
  };
}

function handleResize(): void {
  syncOverlayLayout(true);
}

function handleScroll(): void {
  syncOverlayLayout(false);
}

function bindEditor(): void {
  const nextEditor = isActive.value
    ? (rootElement.value?.querySelector<HTMLTextAreaElement>("textarea") ??
      null)
    : null;
  if (nextEditor === editor) {
    if (editor) syncOverlayLayout(true);
    return;
  }

  editor?.removeEventListener("scroll", handleScroll);
  resizeObserver?.disconnect();
  resizeObserver = null;
  editor = nextEditor;
  if (!editor) return;
  editor.addEventListener("scroll", handleScroll, { passive: true });
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(editor);
  }
  syncOverlayLayout(true);
}

onMounted(() => {
  if (isActive.value) void nextTick(bindEditor);
});
watch(isActive, () => void nextTick(bindEditor), { flush: "post" });
watch(
  () => props.content,
  () => {
    if (!isActive.value) return;
    void nextTick(() => syncOverlayLayout(false));
  },
  { flush: "post" }
);
onBeforeUnmount(() => {
  editor?.removeEventListener("scroll", handleScroll);
  resizeObserver?.disconnect();
});
</script>

<template>
  <div ref="rootElement" class="editor-search-highlight-surface">
    <div
      v-if="readingRange"
      class="editor-search-highlight-overlay"
      :style="overlayStyle"
      aria-hidden="true"
    >
      <div class="editor-search-highlight-content" :style="contentStyle">
        {{ content.slice(0, readingRange.start)
        }}<mark class="editor-reading-mark">{{
          content.slice(readingRange.start, readingRange.end)
        }}</mark
        >{{ content.slice(readingRange.end) }}
      </div>
    </div>
    <div
      v-if="segments.length"
      class="editor-search-highlight-overlay"
      :style="overlayStyle"
      aria-hidden="true"
    >
      <div class="editor-search-highlight-content" :style="contentStyle">
        <template v-for="(segment, index) in segments" :key="index">
          <mark
            v-if="segment.match"
            class="editor-search-highlight-mark"
            :class="{ 'is-active': segment.active }"
            >{{ segment.text }}</mark
          >
          <template v-else>{{ segment.text }}</template>
        </template>
      </div>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.editor-search-highlight-surface {
  position: relative;
  display: grid;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.editor-search-highlight-surface :deep(textarea) {
  position: relative;
  z-index: 1;
  grid-area: 1 / 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: transparent;
}

.editor-search-highlight-overlay {
  position: absolute;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.editor-search-highlight-content {
  box-sizing: border-box;
  color: transparent;
  transform-origin: top left;
}

.editor-search-highlight-mark {
  padding: 0;
  border-radius: 2px;
  background: color-mix(in srgb, var(--accent) 24%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 34%, transparent);
  color: transparent;
}

.editor-reading-mark {
  padding: 0;
  border-radius: 3px;
  background-color: var(--reading-highlight);
  box-shadow: 0 0 0 2px var(--reading-highlight);
  color: transparent;
}

.editor-search-highlight-mark.is-active {
  background: color-mix(in srgb, var(--accent) 52%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 72%, transparent);
}
</style>

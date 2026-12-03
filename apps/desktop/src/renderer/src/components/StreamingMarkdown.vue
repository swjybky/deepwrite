<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  createIncrementalMarkdownRenderer,
  renderMarkdown,
  type MarkdownBlock
} from "../utils/renderMarkdown";
import { createStreamingMarkdownScheduler } from "./streamingMarkdownScheduler";

const props = withDefaults(
  defineProps<{
    content: string;
    streaming?: boolean;
  }>(),
  { streaming: false }
);

const isSsr = typeof document === "undefined";
const ssrHtml = isSsr ? computed(() => renderMarkdown(props.content)) : null;

type BlockDomNode = Element | Text;

const host = ref<HTMLElement>();
const incremental = createIncrementalMarkdownRenderer();
const renderedBlocks: Array<{ html: string; node: BlockDomNode }> = [];
let renderedContent: string | undefined;
let templateEl: HTMLTemplateElement | undefined;

function parseBlockNode(doc: Document, html: string): BlockDomNode {
  if (!templateEl || templateEl.ownerDocument !== doc) {
    templateEl = doc.createElement("template");
  }
  templateEl.innerHTML = html;
  const element = templateEl.content.firstElementChild;
  if (element) {
    templateEl.content.replaceChildren();
    return element;
  }
  const text = templateEl.content.textContent ?? "";
  templateEl.content.replaceChildren();
  return doc.createTextNode(text);
}

function syncBlocksToDom(
  element: HTMLElement,
  blocks: readonly MarkdownBlock[]
): void {
  let prefix = 0;
  const sharedLength = Math.min(renderedBlocks.length, blocks.length);
  while (
    prefix < sharedLength &&
    renderedBlocks[prefix]!.html === blocks[prefix]!.html
  ) {
    prefix += 1;
  }

  const doc = element.ownerDocument;
  for (let index = prefix; index < blocks.length; index += 1) {
    const html = blocks[index]!.html;
    const nextNode = parseBlockNode(doc, html);
    if (index < renderedBlocks.length) {
      renderedBlocks[index]!.node.replaceWith(nextNode);
      renderedBlocks[index] = { html, node: nextNode };
    } else {
      element.appendChild(nextNode);
      renderedBlocks.push({ html, node: nextNode });
    }
  }

  for (
    let index = renderedBlocks.length - 1;
    index >= blocks.length;
    index -= 1
  ) {
    renderedBlocks[index]!.node.remove();
  }
  renderedBlocks.length = blocks.length;
}

function renderContent(): void {
  const element = host.value;
  if (!element || props.content === renderedContent) return;
  renderedContent = props.content;
  const blocks = incremental.update(renderedContent);
  syncBlocksToDom(element, blocks);
}

const scheduler = createStreamingMarkdownScheduler(renderContent);

onMounted(renderContent);

watch(
  [() => props.content, () => props.streaming],
  () => {
    if (isSsr) return;
    if (props.streaming) {
      scheduler.schedule();
      return;
    }
    scheduler.flush();
  },
  { flush: "post" }
);

onBeforeUnmount(() => {
  scheduler.dispose();
  incremental.reset();
  renderedBlocks.length = 0;
  templateEl = undefined;
});
</script>

<template>
  <!-- renderMarkdown escapes source text before adding its allowlisted HTML subset. -->
  <div
    v-if="ssrHtml !== null"
    class="markdown-content message-markdown"
    :class="{ 'streaming-markdown': streaming }"
    v-html="ssrHtml"
  />
  <div
    v-else
    ref="host"
    class="markdown-content message-markdown"
    :class="{ 'streaming-markdown': streaming }"
  />
</template>

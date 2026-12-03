import { createScopedTranslator, locale } from "../i18n";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  toRaw,
  watch,
  type Ref
} from "vue";
import type { ChatMessage } from "../types/conversation";
import { createConversationViewportAnchor } from "./conversationViewportAnchor";

const t = createScopedTranslator("workspace");

export interface ConversationTurn {
  id: string;
  number: number;
  prompt: string;
  response: string | undefined;
}

interface ConversationTurnNavigatorOptions {
  messages: () => readonly ChatMessage[];
  currentSessionId: () => string;
  scroller: Ref<HTMLElement | undefined>;
  messageList: Ref<HTMLElement | undefined>;
  beforeNavigate: () => void;
  followsTail?: () => boolean;
  onTailContentResize?: () => void;
}

const COMPACT_SOURCE_LIMIT = 2_400;

interface CachedTurnSummary {
  prefix: string;
  attachmentKey: string;
  locale: string;
  maxLength: number;
  hasText: boolean;
  text: string;
}

const turnSummaryCache = new WeakMap<object, CachedTurnSummary>();

function compactConversationText(
  content: string,
  fallback: string,
  maxLength: number
): string {
  const compact = content
    .slice(0, COMPACT_SOURCE_LIMIT)
    .replace(/```[\s\S]*?```/g, t("builtins.codeExcerpt"))
    .replace(/!\[[^\]]*]\([^)]*\)/g, t("builtins.image"))
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[`*_~>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const text = compact || fallback;
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function attachmentKeyFor(message: ChatMessage): string {
  const attachments = message.attachments;
  if (!attachments?.length) return "";
  let key = "";
  for (let index = 0; index < attachments.length; index += 1) {
    const name = attachments[index]?.name;
    if (name) key = key ? `${key}\0${name}` : name;
  }
  return key;
}

function cachedTurnText(
  message: ChatMessage,
  maxLength: number,
  computeFallback?: () => string
): { hasText: boolean; text: string } {
  const content = message.content;
  const prefix =
    content.length > COMPACT_SOURCE_LIMIT
      ? content.slice(0, COMPACT_SOURCE_LIMIT)
      : content;
  const raw = toRaw(message);
  const currentLocale = locale.value;
  const attachmentKey = computeFallback ? attachmentKeyFor(message) : "";
  const cached = turnSummaryCache.get(raw);
  if (
    cached &&
    cached.prefix === prefix &&
    cached.attachmentKey === attachmentKey &&
    cached.locale === currentLocale &&
    cached.maxLength === maxLength
  ) {
    return { hasText: cached.hasText, text: cached.text };
  }
  const hasText = /\S/.test(content);
  const fallback = !hasText && computeFallback ? computeFallback() : "";
  const text =
    hasText || computeFallback
      ? compactConversationText(prefix, fallback, maxLength)
      : "";
  turnSummaryCache.set(raw, {
    prefix,
    attachmentKey,
    locale: currentLocale,
    maxLength,
    hasText,
    text
  });
  return { hasText, text };
}

function promptFallback(message: ChatMessage): string {
  const attachmentNames = message.attachments
    ?.map((attachment) => attachment.name)
    .filter(Boolean)
    .join("、");
  return attachmentNames
    ? t("conversationTurnNavigator.attachments", {
        attachmentNames: attachmentNames
      })
    : t("conversationTurnNavigator.noText");
}

export function buildConversationTurns(
  messages: readonly ChatMessage[]
): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  let pendingTurn: ConversationTurn | undefined;
  for (const message of messages) {
    if (message.role === "user") {
      pendingTurn = {
        id: message.id,
        number: turns.length + 1,
        prompt: cachedTurnText(message, 72, () => promptFallback(message)).text,
        response: undefined
      };
      turns.push(pendingTurn);
    } else if (pendingTurn && message.role === "assistant") {
      const response = cachedTurnText(message, 132);
      if (response.hasText) {
        pendingTurn.response = response.text;
        pendingTurn = undefined;
      }
    }
  }
  return turns;
}

function sameTurns(
  left: readonly ConversationTurn[],
  right: readonly ConversationTurn[]
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.id !== b.id ||
      a.number !== b.number ||
      a.prompt !== b.prompt ||
      a.response !== b.response
    ) {
      return false;
    }
  }
  return true;
}

export function useConversationTurnNavigator(
  options: ConversationTurnNavigatorOptions
) {
  const activeTurnId = ref<string | null>(null);
  const followsTail = () => options.followsTail?.() ?? false;
  const turns = computed<ConversationTurn[]>((previous) => {
    const next = buildConversationTurns(options.messages());
    return previous && sameTurns(previous, next) ? previous : next;
  });
  let updateFrame: number | undefined;
  let resizeObserver: ResizeObserver | undefined;
  const viewportAnchor = createConversationViewportAnchor({
    container: () => options.scroller.value,
    element: (id) => messageElements.get(id),
    followsTail,
    onSettled: scheduleActiveTurnUpdate
  });

  const messageElements = new Map<string, HTMLElement>();
  let turnElements: HTMLElement[] = [];

  function syncTailActiveTurn(): void {
    const lastTurnId = turns.value.at(-1)?.id ?? null;
    if (activeTurnId.value !== lastTurnId) {
      activeTurnId.value = lastTurnId;
    }
  }

  function rebuildElementIndex(): void {
    messageElements.clear();
    const elements = options.messageList.value?.querySelectorAll<HTMLElement>(
      ".message[data-conversation-message-id]"
    );
    for (const element of elements ?? []) {
      const id = element.dataset.conversationMessageId;
      if (id) messageElements.set(id, element);
    }
    turnElements = turns.value.flatMap((turn) => {
      const element = messageElements.get(turn.id);
      return element ? [element] : [];
    });
  }

  function updateActiveTurn(): void {
    if (followsTail()) {
      syncTailActiveTurn();
      return;
    }
    const container = options.scroller.value;
    if (!container || !turnElements.length) {
      activeTurnId.value = null;
      return;
    }
    const focusLine =
      container.getBoundingClientRect().top + container.clientHeight * 0.34;
    // DOM order follows turn order. Read only log(n) positions, using current
    // geometry so font changes and expanded details need no stale height cache.
    let low = 0;
    let high = turnElements.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (turnElements[middle]!.getBoundingClientRect().top <= focusLine)
        low = middle + 1;
      else high = middle;
    }
    const activeElement = turnElements[Math.max(0, low - 1)];
    activeTurnId.value = activeElement?.dataset.conversationMessageId ?? null;
    if (activeElement && activeTurnId.value)
      viewportAnchor.capture(
        activeTurnId.value,
        activeElement.getBoundingClientRect().top -
          container.getBoundingClientRect().top
      );
  }

  function scheduleActiveTurnUpdate(): void {
    if (followsTail()) {
      if (updateFrame !== undefined) {
        globalThis.cancelAnimationFrame(updateFrame);
        updateFrame = undefined;
      }
      syncTailActiveTurn();
      return;
    }
    if (updateFrame !== undefined) return;
    updateFrame = globalThis.requestAnimationFrame(() => {
      updateFrame = undefined;
      updateActiveTurn();
    });
  }

  function scrollToTurn(messageId: string): void {
    const container = options.scroller.value;
    const element = messageElements.get(messageId);
    if (!container || !element) return;
    viewportAnchor.cancel();
    options.beforeNavigate();
    activeTurnId.value = messageId;
    const targetTop =
      container.scrollTop +
      element.getBoundingClientRect().top -
      container.getBoundingClientRect().top -
      22;
    const reduceMotion = globalThis.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const longJump =
      Math.abs(targetTop - container.scrollTop) > container.clientHeight * 3 ||
      !!options.messageList.value?.querySelector?.(
        ".conversation-message-group.is-deferred"
      );
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: reduceMotion || longJump ? "auto" : "smooth"
    });
  }

  function handleResize(): void {
    viewportAnchor.resize();
    if (followsTail()) {
      syncTailActiveTurn();
      options.onTailContentResize?.();
      return;
    }
    scheduleActiveTurnUpdate();
  }

  async function observeCurrentElements(): Promise<void> {
    await nextTick();
    rebuildElementIndex();
    viewportAnchor.connect();
    resizeObserver?.disconnect();
    if (!resizeObserver) return;
    if (options.scroller.value) resizeObserver.observe(options.scroller.value);
    if (options.messageList.value) {
      resizeObserver.observe(options.messageList.value);
    }
    updateActiveTurn();
  }

  onMounted(() => {
    resizeObserver = new ResizeObserver(handleResize);
    void observeCurrentElements();
  });

  watch(
    () => [
      options.currentSessionId(),
      options.messageList.value,
      options.scroller.value,
      ...options.messages().map((message) => message.id)
    ],
    () => void observeCurrentElements()
  );

  onBeforeUnmount(() => {
    if (updateFrame !== undefined) {
      globalThis.cancelAnimationFrame(updateFrame);
    }
    resizeObserver?.disconnect();
    viewportAnchor.dispose();
  });

  return {
    activeTurnId,
    scheduleActiveTurnUpdate,
    scrollToTurn,
    turns
  };
}

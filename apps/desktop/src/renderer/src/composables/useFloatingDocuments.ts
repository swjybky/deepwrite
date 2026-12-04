import {
  inject,
  onBeforeUnmount,
  ref,
  shallowRef,
  type InjectionKey,
  type Ref
} from "vue";
import type { LongWorkspaceFileReference } from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import {
  clampAllFloatingWindows,
  closeFloatingWindow,
  floatingDocumentKey,
  focusFloatingWindow,
  moveFloatingWindow,
  openOrFocusFloatingWindow,
  type FloatingDocumentRect,
  type FloatingDocumentSource,
  type FloatingDocumentWindow,
  type FloatingDocumentWindowRequest,
  type FloatingViewportSize,
  type OpenFloatingDocumentResult
} from "./floatingDocuments";

export interface FloatingDocumentInitialSeed {
  content?: string | undefined;
  savedContent?: string | undefined;
  loaded?: boolean | undefined;
  revision?: string | undefined;
  file?: LongWorkspaceFileReference | undefined;
}

export interface OpenFloatingDocumentRequest extends FloatingDocumentWindowRequest {
  initialSeed?: FloatingDocumentInitialSeed | undefined;
}

export interface FloatingDocumentsPort {
  windows: Readonly<Ref<FloatingDocumentWindow[]>>;
  highlightedKey: Readonly<Ref<string | null>>;
  isFloating(source: FloatingDocumentSource): boolean;
  openFloating(
    request: OpenFloatingDocumentRequest
  ): OpenFloatingDocumentResult;
  focusFloating(key: string): void;
  closeFloating(key: string): void;
  updateRect(key: string, rect: FloatingDocumentRect): void;
}

export const FLOATING_DOCUMENTS_PORT: InjectionKey<FloatingDocumentsPort> =
  Symbol("floating-documents-port");

export interface FloatingDocumentsCoordinatorOptions {
  viewport?: () => FloatingViewportSize;
  notifyLimitReached?: (limit: number) => void;
}

function defaultViewport(): FloatingViewportSize {
  if (typeof window === "undefined") {
    return { width: 1280, height: 800 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight
  };
}

export function useFloatingDocuments(
  options: FloatingDocumentsCoordinatorOptions = {}
) {
  const t = createScopedTranslator("components.floatingDocument");
  const windows = shallowRef<FloatingDocumentWindow[]>([]);
  const highlightedKey = ref<string | null>(null);
  const initialSeeds = new Map<string, FloatingDocumentInitialSeed>();
  const flushHandlers = new Map<string, () => Promise<void>>();
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const getViewport = options.viewport ?? defaultViewport;
  const notifyLimitReached =
    options.notifyLimitReached ??
    ((limit: number) => uiMessage.warning(t("limitReached", { limit })));

  function clearHighlightTimer(): void {
    if (highlightTimer !== undefined) {
      clearTimeout(highlightTimer);
      highlightTimer = undefined;
    }
  }

  function triggerHighlight(key: string): void {
    clearHighlightTimer();
    highlightedKey.value = key;
    highlightTimer = setTimeout(() => {
      highlightTimer = undefined;
      if (highlightedKey.value === key) {
        highlightedKey.value = null;
      }
    }, 900);
  }

  function isFloating(source: FloatingDocumentSource): boolean {
    const key = floatingDocumentKey(source);
    return windows.value.some((win) => win.key === key);
  }

  function openFloating(
    request: OpenFloatingDocumentRequest
  ): OpenFloatingDocumentResult {
    const transition = openOrFocusFloatingWindow(
      windows.value,
      {
        source: request.source,
        title: request.title,
        subtitle: request.subtitle,
        readOnly: request.readOnly
      },
      getViewport()
    );
    if (transition.status === "limit_reached") {
      notifyLimitReached(transition.limit);
      return { status: "limit_reached", limit: transition.limit };
    }
    if (transition.status === "opened" && request.initialSeed) {
      initialSeeds.set(transition.window.key, request.initialSeed);
    }
    windows.value = transition.windows;
    if (transition.status === "focused") {
      triggerHighlight(transition.window.key);
      return { status: "focused", window: transition.window };
    }
    return { status: "opened", window: transition.window };
  }

  function focusFloating(key: string): void {
    const next = focusFloatingWindow(windows.value, key);
    if (next !== windows.value) {
      windows.value = next;
    }
  }

  function updateRect(key: string, rect: FloatingDocumentRect): void {
    windows.value = moveFloatingWindow(windows.value, key, rect, getViewport());
  }

  function closeFloating(key: string): void {
    initialSeeds.delete(key);
    flushHandlers.delete(key);
    if (highlightedKey.value === key) {
      clearHighlightTimer();
      highlightedKey.value = null;
    }
    windows.value = closeFloatingWindow(windows.value, key);
  }

  function closeWhere(
    predicate: (win: FloatingDocumentWindow) => boolean
  ): void {
    const toClose = windows.value.filter(predicate);
    for (const win of toClose) {
      closeFloating(win.key);
    }
  }

  function consumeInitialSeed(
    key: string
  ): FloatingDocumentInitialSeed | undefined {
    const seed = initialSeeds.get(key);
    initialSeeds.delete(key);
    return seed;
  }

  function registerFlushHandler(
    key: string,
    handler: () => Promise<void>
  ): () => void {
    flushHandlers.set(key, handler);
    return () => {
      if (flushHandlers.get(key) === handler) {
        flushHandlers.delete(key);
      }
    };
  }

  async function flushAll(): Promise<void> {
    await Promise.allSettled([...flushHandlers.values()].map((fn) => fn()));
  }

  function handleWindowResize(): void {
    if (disposed || windows.value.length === 0) return;
    windows.value = clampAllFloatingWindows(windows.value, getViewport());
  }

  if (typeof window !== "undefined") {
    window.addEventListener("resize", handleWindowResize);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearHighlightTimer();
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", handleWindowResize);
    }
    initialSeeds.clear();
    flushHandlers.clear();
  }

  onBeforeUnmount(dispose);

  const port: FloatingDocumentsPort = {
    windows,
    highlightedKey,
    isFloating,
    openFloating,
    focusFloating,
    closeFloating,
    updateRect
  };

  return {
    port,
    windows,
    highlightedKey,
    isFloating,
    openFloating,
    focusFloating,
    closeFloating,
    closeWhere,
    updateRect,
    consumeInitialSeed,
    registerFlushHandler,
    flushAll,
    dispose
  };
}

export function injectFloatingDocumentsPort(): FloatingDocumentsPort | null {
  return inject(FLOATING_DOCUMENTS_PORT, null);
}

import { createScopedTranslator } from "../i18n";
import {
  createShortWorkspaceContentRevision,
  type DeepWriteApi
} from "@deepwrite/contracts/renderer";
import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from "vue";
import { systemEventCenter } from "../events/systemEventCenter";
import { formatError, getErrorCode } from "../i18n/errors";
import { subscribeWritingContextUpdated } from "./writingContextSync";

const t = createScopedTranslator("workspace.writingContextCoordinator");

export interface WritingContextMutationCompletion {
  expectedRevision?: string;
  succeed(): void;
  fail(): void;
}

export interface WritingContextNotifications {
  success(message: string): void;
  error(message: string): void;
}

export interface WritingContextCoordinatorOptions {
  bookId: Readonly<Ref<string | null>>;
  api: () => DeepWriteApi["catalog"] | undefined;
  notifications: WritingContextNotifications;
}

export function useWritingContextCoordinator(
  options: WritingContextCoordinatorOptions
) {
  const content = ref<string | null>(null);
  const loading = ref(false);
  const pending = ref(false);
  let requestEpoch = 0;
  let truncated = false;

  async function load(bookId: string): Promise<void> {
    const api = options.api();
    if (!api) {
      content.value = null;
      return;
    }
    const epoch = ++requestEpoch;
    loading.value = true;
    try {
      const result = await api.readWritingContext({ bookId });
      if (epoch === requestEpoch && options.bookId.value === bookId) {
        content.value = result.content;
        truncated = result.truncated;
      }
    } catch (error: unknown) {
      if (epoch === requestEpoch && options.bookId.value === bookId) {
        options.notifications.error(
          formatError(error, t("failedToReadProjectContext"))
        );
      }
    } finally {
      if (epoch === requestEpoch) loading.value = false;
    }
  }

  watch(
    options.bookId,
    (bookId) => {
      requestEpoch += 1;
      content.value = null;
      truncated = false;
      loading.value = false;
      if (bookId) void load(bookId);
    },
    { immediate: true }
  );

  const unsubscribe = systemEventCenter.subscribe(
    "externalControl.resource_changed",
    ({ payload }) => {
      if (
        payload.domain === "work" &&
        payload.resourceId === options.bookId.value
      ) {
        void load(payload.resourceId);
      }
    }
  );
  const unsubscribeContextUpdated = subscribeWritingContextUpdated(
    (updatedBookId, nextContent) => {
      if (updatedBookId !== options.bookId.value) return;
      if (nextContent !== undefined) {
        requestEpoch += 1;
        content.value = nextContent;
        truncated = false;
        loading.value = false;
      } else {
        void load(updatedBookId);
      }
    }
  );
  if (getCurrentScope()) {
    onScopeDispose(() => {
      unsubscribe();
      unsubscribeContextUpdated();
    });
  }

  async function save(
    nextContent: string,
    completion: WritingContextMutationCompletion
  ): Promise<void> {
    const bookId = options.bookId.value;
    const api = options.api();
    if (!bookId || !api || pending.value) {
      completion.fail();
      return;
    }
    pending.value = true;
    try {
      // A known truncated context can still be repaired in the desktop UI.
      const expectedRevision =
        truncated &&
        content.value !== null &&
        completion.expectedRevision ===
          createShortWorkspaceContentRevision(content.value)
          ? undefined
          : completion.expectedRevision;
      await api.writeWritingContext({
        bookId,
        content: nextContent,
        ...(expectedRevision === undefined ? {} : { expectedRevision })
      });
      if (options.bookId.value === bookId) {
        content.value = nextContent;
        truncated = false;
      }
      options.notifications.success(t("projectContextSaved"));
      completion.succeed();
    } catch (error: unknown) {
      options.notifications.error(
        formatError(error, t("failedToSaveProjectContext"))
      );
      completion.fail();
      if (
        getErrorCode(error) === "catalog.conflict" &&
        options.bookId.value === bookId
      ) {
        await load(bookId);
      }
    } finally {
      pending.value = false;
    }
  }

  return { content, loading, pending, save };
}

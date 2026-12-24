import { computed, inject, ref, watch } from "vue";
import type { ManualRevisionWorkspace } from "@deepwrite/contracts/renderer";
import {
  manualRevisionUiKey,
  useManualRevisionBookSession
} from "../../composables/manualRevisionUiBridge";
import { useManualRevisionExperience } from "../../composables/useManualRevisionExperience";
import type { ManualRevisionTransferRequest } from "../ManualRevisionTransferDialog.vue";

/**
 * The distilled experience section shared by every book type's management
 * dialog. It is unavailable when the dialog is not hosted by the workspace.
 */
export function useBookManagementExperience(options: {
  open(): boolean;
  book():
    { workspace: ManualRevisionWorkspace; bookId: string } | null | undefined;
  close(): void;
}) {
  const bridge = inject(manualRevisionUiKey, null);
  if (!bridge) return null;
  const { history, sentCount } = bridge;
  const active = ref(false);
  const transfer = ref<ManualRevisionTransferRequest | null>(null);
  const book = computed(() => (options.open() && options.book()) || null);
  const session = useManualRevisionBookSession(bridge, () =>
    active.value ? book.value : null
  );
  const experience = useManualRevisionExperience({
    doc: () => session.value.experienceDoc.value,
    write: (content, expected) =>
      session.value.saveExperience(content, expected)
  });
  watch(
    () => book.value && `${book.value.workspace}:${book.value.bookId}`,
    () => {
      active.value = false;
      transfer.value = null;
    }
  );
  // The records dialog edits the same book through its own session.
  watch(history, (current) => {
    if (!current && active.value) void session.value.refreshBookData();
  });
  // The conversation is behind this dialog.
  watch(sentCount, () => {
    if (book.value) options.close();
  });
  return {
    ...experience,
    active,
    book,
    transfer,
    records: computed(() => session.value.records.value),
    childOpen: computed(
      () => active.value && Boolean(transfer.value || history.value)
    ),
    openRecords() {
      if (book.value) bridge.openHistory(book.value, { initialTab: "records" });
    }
  };
}

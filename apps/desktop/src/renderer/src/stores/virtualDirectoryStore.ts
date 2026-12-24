import { formatError, getErrorPayload } from "../i18n/errors";
import { shallowRef, ref } from "vue";
import type {
  VirtualDirectoryOverview,
  VirtualDirectoryBookPreview,
  VirtualDirectoryConflict
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { uiMessage } from "../ui-feedback";
import { vdirT as t } from "../components/virtualDirectoryLabels";

export const overview = shallowRef<VirtualDirectoryOverview>();
export const directoryPreview = shallowRef<VirtualDirectoryBookPreview>();
export const directoryBusy = ref(false);
const api = () => deepwriteApi()!.virtualDirectory;
export function startVirtualDirectory() {
  const bridge = deepwriteApi();
  if (!bridge?.virtualDirectory) return;
  const unsubscribe = bridge.events.subscribe((event) => {
    if (event.type === "virtualDirectory.stateChanged")
      overview.value = event.payload;
  });
  void refresh();
  return unsubscribe;
}
async function request<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    uiMessage.error(formatError(e, t("failed")));
    return undefined;
  }
}
async function change(fn: () => Promise<VirtualDirectoryOverview>) {
  directoryBusy.value = true;
  try {
    const next = await request(fn);
    if (next) overview.value = next;
    return !!next;
  } finally {
    directoryBusy.value = false;
  }
}
// A read: queued behind a slow sync, it must not lock the page's controls.
export async function refresh() {
  if (!deepwriteApi()?.virtualDirectory) return;
  const next = await request(() => api().overview());
  if (next) overview.value = next;
}
export interface ToggleMasterResult {
  ok: boolean;
  rootError?: string;
}
export function isVirtualDirectoryRootError(error: unknown): boolean {
  const code = getErrorPayload(error)?.code;
  return typeof code === "string" && code.startsWith("virtualDirectory.root.");
}
export async function toggleMaster(
  enabled: boolean
): Promise<ToggleMasterResult> {
  directoryBusy.value = true;
  try {
    overview.value = await api().setEnabled(enabled);
    return { ok: true };
  } catch (e) {
    const message = formatError(e, t("failed"));
    if (enabled && isVirtualDirectoryRootError(e)) {
      return { ok: false, rootError: message };
    }
    uiMessage.error(message);
    return { ok: false };
  } finally {
    directoryBusy.value = false;
  }
}
export const setRootPath = (path: string) =>
  change(() => api().setRootPath(path));
export const chooseRootPath = () => request(() => api().chooseRootPath());
export const resetRootPath = () => change(() => api().resetRootPath());
export const toggleIncludeGlobalLibrary = (enabled: boolean) =>
  change(() => api().setIncludeGlobalLibrary(enabled));
export const addBooks = (ids: string[]) =>
  change(() => api().addBooks([...ids]));
export const toggleBook = (id: string, enabled: boolean) =>
  change(() => api().setBookEnabled(id, enabled));
export const removeBook = (id: string) => change(() => api().removeBook(id));
export const syncingBookId = ref<string>();
export const syncBook = async (id: string) => {
  syncingBookId.value = id;
  try {
    if (
      (await change(() => api().syncBook(id))) &&
      !overview.value?.mappedBooks.find((b) => b.bookId === id)?.error
    )
      uiMessage.success(t("synced"));
  } finally {
    syncingBookId.value = undefined;
  }
};
export const openRootFolder = () => request(() => api().openRootFolder());
export const openBookFolder = (id: string) =>
  request(async () => {
    await api().openBookFolder(id);
    uiMessage.success(t("opened"));
  });
export const previewBook = async (id: string) => {
  directoryPreview.value = await request(() => api().previewBook(id));
};
export const resolveConflict = async (
  c: VirtualDirectoryConflict,
  choice: "keep-truth" | "use-local"
) => {
  const ok = await change(() => api().resolveConflict(c.bookId, c.id, choice));
  const next = overview.value?.mappedBooks
    .find((b) => b.bookId === c.bookId)
    ?.conflicts.find(
      (item) => item.conflictCopyRelPath === c.conflictCopyRelPath
    );
  if (ok && next && next.id !== c.id) uiMessage.warning(t("reviewAgain"));
  return ok;
};
export const resolveConflicts = async (
  bookId: string,
  choice: "keep-truth" | "use-local",
  conflictIds?: string[]
) => {
  const before =
    overview.value?.mappedBooks.find((b) => b.bookId === bookId)?.conflicts ??
    [];
  const targetCount = conflictIds?.length ?? before.length;
  const ok = await change(() =>
    api().resolveConflicts(bookId, choice, conflictIds)
  );
  if (!ok) return false;
  const after =
    overview.value?.mappedBooks.find((b) => b.bookId === bookId)?.conflicts ??
    [];
  const cleared = Math.max(0, before.length - after.length);
  if (after.length > 0 && cleared < targetCount)
    uiMessage.warning(t("reviewAgain"));
  else if (cleared > 0 && choice === "keep-truth")
    uiMessage.success(t("conflictResolvedAll", { count: cleared }));
  return ok;
};
export const resumeBookSync = (id: string) =>
  change(() => api().resumeBookSync(id));

import { formatError, getErrorPayload } from "../i18n/errors";
import { shallowRef, ref, type InjectionKey } from "vue";
import type {
  VirtualDirectoryOverview,
  VirtualDirectoryBookPreview,
  VirtualDirectoryConflict
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { uiMessage } from "../ui-feedback";
import {
  vdirT as t,
  type DirectoryAction
} from "../components/virtualDirectoryLabels";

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
    uiMessage.error(getErrorPayload(e)?.message ?? formatError(e, t("failed")));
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
export async function refresh() {
  if (deepwriteApi()?.virtualDirectory) await change(() => api().overview());
}
export const toggleMaster = (enabled: boolean) =>
  change(() => api().setEnabled(enabled));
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
export const syncBook = async (id: string) => {
  if (
    (await change(() => api().syncBook(id))) &&
    !overview.value?.mappedBooks.find((b) => b.bookId === id)?.error
  )
    uiMessage.success(t("synced"));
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
export const resolveConflict = (
  c: VirtualDirectoryConflict,
  choice: "keep-truth" | "use-local"
) => change(() => api().resolveConflict(c.bookId, c.id, choice));
export const resumeBookSync = (id: string) =>
  change(() => api().resumeBookSync(id));
export const copyPrompt = (id: string) =>
  request(async () => {
    await navigator.clipboard.writeText(await api().buildPrompt(id));
    uiMessage.success(t("copied"));
  });
export const directoryActionKey: InjectionKey<typeof directoryAction> =
  Symbol("directoryAction");
export async function directoryAction(id: string, action: DirectoryAction) {
  switch (action) {
    case "tree":
      return previewBook(id);
    case "gemini":
      return copyPrompt(id);
    case "openDir":
      return openBookFolder(id);
    case "stop":
      if (await toggleBook(id, false)) uiMessage.success(t("stopped"));
      return;
    default: {
      if (await (action === "start" ? addBooks([id]) : toggleBook(id, true))) {
        const error = overview.value?.mappedBooks.find(
          (b) => b.bookId === id
        )?.error;
        if (error) uiMessage.error(error);
        else
          uiMessage.success(t("started"), {
            action: { label: t("openDir"), run: () => void openBookFolder(id) }
          });
      }
    }
  }
}

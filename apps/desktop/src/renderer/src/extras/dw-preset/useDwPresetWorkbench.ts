import { useDetachedDraft } from "../../composables/useDetachedDraft";
import {
  DW_PRESET_ERROR_CODES,
  type DwPreset,
  type DwPresetInvalidFile,
  type DwPresetSummary,
  type DwPresetTrashItem
} from "@deepwrite/contracts/renderer";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { deepwriteApi } from "../../api/deepwrite";
import { systemEventCenter } from "../../events/systemEventCenter";
import { getErrorPayload } from "../../i18n/errors";
import { dwPresetLeaveGuard } from "../../stores/dwPresetLeaveGuard";
import {
  dwPresetWorkbenchTarget,
  resolveRequestedPreset
} from "../../stores/dwPresetWorkbenchTarget";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import {
  firstPresetIssue,
  isDwPresetDirty,
  type DwPresetIssue
} from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";

function errorText(error: unknown, fallback: string): string {
  return getErrorPayload(error)?.message || fallback;
}

export function useDwPresetWorkbench() {
  const api = deepwriteApi()?.dwPreset;
  const summaries = shallowRef<DwPresetSummary[]>([]);
  const invalid = shallowRef<DwPresetInvalidFile[]>([]);
  const trash = shallowRef<DwPresetTrashItem[]>([]);
  const loaded = ref(false);
  const selectedId = ref<string | null>(null);
  const base = shallowRef<DwPreset | null>(null);
  const draft = shallowRef<DwPreset | null>(null);
  const saving = ref(false);
  const busy = ref(false);
  const conflict = ref(false);

  const dirty = computed(() => isDwPresetDirty(base.value, draft.value));

  async function refresh(): Promise<void> {
    if (!api) return;
    try {
      const [list, deleted] = await Promise.all([api.list(), api.listTrash()]);
      summaries.value = list.presets;
      invalid.value = list.invalid;
      trash.value = deleted.items;
    } catch (error: unknown) {
      uiMessage.error(errorText(error, t("loadFailed")));
    } finally {
      loaded.value = true;
    }
  }

  async function confirmLeave(): Promise<boolean> {
    if (!dirty.value) return true;
    return uiConfirm({
      message: t("discardPrompt"),
      confirmLabel: t("discard"),
      danger: true
    });
  }

  function install(preset: DwPreset | null): void {
    base.value = preset;
    draft.value = preset;
    selectedId.value = preset?.id ?? null;
    conflict.value = false;
  }

  async function open(id: string): Promise<boolean> {
    if (!api) return false;
    try {
      install(await api.get({ id }));
      return true;
    } catch (error: unknown) {
      uiMessage.error(errorText(error, t("openFailed")));
      await refresh();
      return false;
    }
  }

  async function select(id: string): Promise<void> {
    if (id === selectedId.value || busy.value) return;
    if (!(await confirmLeave())) return;
    await open(id);
  }

  async function save(): Promise<DwPresetIssue | null> {
    const current = draft.value;
    if (!api || !current || saving.value) return null;
    const issue = firstPresetIssue(current, {
      persona: t("tabPersona"),
      parts: t("tabParts"),
      modes: t("tabModes"),
      info: t("tabInfo")
    });
    if (issue) {
      uiMessage.error(
        t("invalidAt", { location: issue.location, message: issue.message })
      );
      return issue;
    }
    saving.value = true;
    try {
      const saved = await api.save({ preset: current });
      if (selectedId.value === saved.id) install(saved);
      uiMessage.success(t("saved"));
      await refresh();
    } catch (error: unknown) {
      const payload = getErrorPayload(error);
      if (payload?.code === DW_PRESET_ERROR_CODES.conflict) {
        conflict.value = true;
        uiMessage.error(t("conflict"));
      } else if (payload?.code === DW_PRESET_ERROR_CODES.invalid)
        uiMessage.error(payload.message);
      else uiMessage.error(errorText(error, t("saveFailed")));
    } finally {
      saving.value = false;
    }
    return null;
  }

  async function reload(): Promise<void> {
    if (selectedId.value) await open(selectedId.value);
    await refresh();
  }

  function discard(): void {
    draft.value = base.value;
  }

  async function guarded(task: () => Promise<void>): Promise<void> {
    if (!api || busy.value) return;
    busy.value = true;
    try {
      await task();
    } finally {
      busy.value = false;
    }
  }

  async function createPreset(
    name: string,
    description = ""
  ): Promise<boolean> {
    if (!api || !(await confirmLeave())) return false;
    let created = false;
    await guarded(async () => {
      try {
        const blank = await api.create({ name });
        install(
          description
            ? await api.save({ preset: { ...blank, description } })
            : blank
        );
        created = true;
        await refresh();
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("createFailed")));
      }
    });
    return created;
  }

  async function duplicate(): Promise<void> {
    const id = selectedId.value;
    if (!api || !id || !(await confirmLeave())) return;
    await guarded(async () => {
      try {
        install(await api.duplicate({ id }));
        await refresh();
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("duplicateFailed")));
      }
    });
  }

  async function remove(): Promise<void> {
    const preset = base.value;
    if (!api || !preset) return;
    const confirmed = await uiConfirm({
      message: t("deleteConfirm", { name: preset.name }),
      confirmLabel: t("delete"),
      danger: true
    });
    if (!confirmed) return;
    await guarded(async () => {
      try {
        await api.delete({ id: preset.id });
        install(null);
        uiMessage.success(t("deleted"));
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("deleteFailed")));
      }
      await refresh();
    });
    await openFirst();
  }

  async function importFile(): Promise<void> {
    if (!api) return;
    let importedId: string | null = null;
    await guarded(async () => {
      try {
        const result = await api.import();
        if (result.status === "cancelled") return;
        importedId = result.preset.id;
        uiMessage.success(
          result.renamed
            ? t("importedRenamed", { name: result.preset.name })
            : t("imported", { name: result.preset.name })
        );
        await refresh();
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("importFailed")));
      }
    });
    if (importedId) await select(importedId);
  }

  async function exportCurrent(): Promise<void> {
    const id = selectedId.value;
    if (!api || !id) return;
    await guarded(async () => {
      try {
        const result = await api.export({ id });
        if (result.status === "saved")
          uiMessage.success(dirty.value ? t("exportedSaved") : t("exported"));
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("exportFailed")));
      }
    });
  }

  async function restore(item: DwPresetTrashItem): Promise<void> {
    if (!api) return;
    let restoredId: string | null = null;
    await guarded(async () => {
      try {
        const result = await api.restore({ fileName: item.fileName });
        restoredId = result.preset.id;
        uiMessage.success(
          result.renamed
            ? t("restoredRenamed", { name: result.preset.name })
            : t("restored", { name: result.preset.name })
        );
      } catch (error: unknown) {
        uiMessage.error(errorText(error, t("restoreFailed")));
      }
      await refresh();
    });
    if (restoredId) await select(restoredId);
  }

  async function loadPreset(id: string): Promise<DwPreset | null> {
    if (!api) return null;
    try {
      return await api.get({ id });
    } catch (error: unknown) {
      uiMessage.error(errorText(error, t("openFailed")));
      return null;
    }
  }

  function setDraft(preset: DwPreset): void {
    draft.value = preset;
  }

  /** An empty editor is a dead end; land on the first preset instead. */
  async function openFirst(): Promise<void> {
    const first = summaries.value[0];
    if (!selectedId.value && first && !dwPresetWorkbenchTarget.value)
      await open(first.id);
  }

  async function openRequested(): Promise<void> {
    if (!loaded.value) return;
    const id = dwPresetWorkbenchTarget.value;
    if (!id) return openFirst();
    dwPresetWorkbenchTarget.value = null;
    const requested = resolveRequestedPreset(summaries.value, id);
    if (requested.kind === "open") await select(requested.id);
    else uiMessage.warning(t("requestedMissing"));
  }

  watch([dwPresetWorkbenchTarget, loaded], openRequested, { immediate: true });

  watch(
    dirty,
    (unsaved) => {
      dwPresetLeaveGuard.value = unsaved ? confirmLeave : null;
    },
    { immediate: true }
  );
  onScopeDispose(() => {
    dwPresetLeaveGuard.value = null;
  });

  // External agents change the library behind the workbench's back.
  onScopeDispose(
    systemEventCenter.subscribe("externalControl.resource_changed", (event) => {
      if (event.payload.domain !== "preset") return;
      void refresh().then(() => {
        const id = selectedId.value;
        if (id !== event.payload.resourceId || dirty.value) return;
        if (summaries.value.some((summary) => summary.id === id)) void open(id);
        else {
          install(null);
          void openFirst();
        }
      });
    })
  );

  useDetachedDraft({
    dirty: () => dirty.value,
    saving: () => saving.value,
    save
  });
  void refresh();

  return {
    available: Boolean(api),
    summaries,
    invalid,
    trash,
    loaded,
    selectedId,
    draft,
    dirty,
    saving,
    busy,
    conflict,
    select,
    save,
    reload,
    discard,
    createPreset,
    duplicate,
    remove,
    importFile,
    exportCurrent,
    restore,
    loadPreset,
    setDraft
  };
}

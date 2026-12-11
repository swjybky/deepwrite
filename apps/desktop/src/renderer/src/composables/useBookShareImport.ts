import { computed, ref } from "vue";
import type {
  BookShareImportPreview,
  BookShareImportResult,
  DeepWriteApi,
  LocalBackupConflictPolicy
} from "@deepwrite/contracts/renderer";
import { registerFeatureMessages } from "../i18n";
import bookShareZh from "../i18n/messages/components/bookShare/zh-CN";
import bookShareEn from "../i18n/messages/components/bookShare/en-US";
import { formatError, getErrorCode } from "../i18n/errors";
import type { UiConfirmRequest } from "../ui-confirm";

type BookShareApi = NonNullable<DeepWriteApi["bookShare"]>;

export interface UseBookShareImportOptions {
  api: () => BookShareApi | undefined;
  notifications: {
    error(message: string): unknown;
    success(message: string): unknown;
    warning(message: string): unknown;
  };
  confirm: (request: UiConfirmRequest) => Promise<boolean>;
  onImported?: (result: BookShareImportResult) => Promise<void> | void;
}

export function useBookShareImport(options: UseBookShareImportOptions) {
  const t = registerFeatureMessages("components.bookShare", {
    "zh-CN": bookShareZh,
    "en-US": bookShareEn
  });

  const preview = ref<BookShareImportPreview | null>(null);
  const choosing = ref(false);
  const importing = ref(false);
  const selectedMaterialKeys = ref<string[]>([]);
  const selectedSkillKeys = ref<string[]>([]);
  const selectedTeamIds = ref<string[]>([]);
  const selectedPresetIds = ref<string[]>([]);
  const conflictPolicy = ref<LocalBackupConflictPolicy>("keep_both");

  const busy = computed(() => choosing.value || importing.value);

  const selectedConflictCount = computed(() => {
    const p = preview.value;
    if (!p) return 0;
    let count = 0;
    if (p.book.status === "conflict_same_id") count += 1;
    const matSet = new Set(selectedMaterialKeys.value);
    for (const item of p.materials) {
      if (item.status === "conflict_same_id" && matSet.has(item.key)) {
        count += 1;
      }
    }
    const skillSet = new Set(selectedSkillKeys.value);
    for (const item of p.skills) {
      if (item.status === "conflict_same_id" && skillSet.has(item.key)) {
        count += 1;
      }
    }
    const teamSet = new Set(selectedTeamIds.value);
    for (const team of p.teams) {
      if (
        (team.status === "conflict_same_id" ||
          team.status === "conflict_same_name") &&
        teamSet.has(team.id)
      ) {
        count += 1;
      }
    }
    const presetSet = new Set(selectedPresetIds.value);
    for (const preset of p.presets) {
      if (
        (preset.status === "conflict_same_id" ||
          preset.status === "conflict_same_name") &&
        presetSet.has(preset.id)
      ) {
        count += 1;
      }
    }
    return count;
  });

  const isReplaceDanger = computed(
    () => conflictPolicy.value === "replace" && selectedConflictCount.value > 0
  );

  async function chooseImportPackage(): Promise<void> {
    const api = options.api();
    if (!api) {
      options.notifications.warning(t("unavailableInBrowser"));
      return;
    }
    if (busy.value) return;
    choosing.value = true;
    try {
      const next = await api.chooseImportPackage();
      if (!next) return;
      preview.value = next;
      conflictPolicy.value = "keep_both";
      selectedMaterialKeys.value = next.materials
        .filter((item) => item.status !== "builtin_skipped")
        .map((item) => item.key);
      selectedSkillKeys.value = next.skills
        .filter((item) => item.status !== "builtin_skipped")
        .map((item) => item.key);
      selectedTeamIds.value = next.teams.map((team) => team.id);
      selectedPresetIds.value = next.presets.map((preset) => preset.id);
    } catch (error: unknown) {
      options.notifications.error(formatError(error, t("importFailed")));
    } finally {
      choosing.value = false;
    }
  }

  function closeImportDialog(): void {
    if (importing.value) return;
    const current = preview.value;
    preview.value = null;
    if (current) {
      void options.api()?.discardImportPreview(current.previewId);
    }
  }

  async function submitImport(): Promise<void> {
    const api = options.api();
    const current = preview.value;
    if (!api || !current || importing.value || !current.diskSpaceSufficient) {
      return;
    }

    if (isReplaceDanger.value) {
      const confirmed = await options.confirm({
        message: t("replaceConfirmBody", {
          count: String(selectedConflictCount.value)
        }),
        confirmLabel: t("replaceConfirmBtn"),
        danger: true
      });
      if (!confirmed) return;
    }

    importing.value = true;
    try {
      const result = await api.applyImport({
        previewId: current.previewId,
        selectedMaterialKeys: [...selectedMaterialKeys.value],
        selectedSkillKeys: [...selectedSkillKeys.value],
        selectedTeamIds: [...selectedTeamIds.value],
        selectedPresetIds: [...selectedPresetIds.value],
        conflictPolicy: conflictPolicy.value,
        ...(isReplaceDanger.value ? { confirmReplace: true } : {})
      });
      preview.value = null;

      const matTotal =
        result.materials.added +
        result.materials.duplicated +
        result.materials.replaced;
      const skillTotal =
        result.skills.added + result.skills.duplicated + result.skills.replaced;
      const teamTotal =
        result.teams.added + result.teams.duplicated + result.teams.replaced;
      const presetTotal =
        result.presets.added +
        result.presets.duplicated +
        result.presets.replaced;
      const auxTotal = matTotal + skillTotal + teamTotal + presetTotal;

      if (result.importedBook.outcome === "skipped" && auxTotal === 0) {
        options.notifications.success(
          t("importIdenticalSuccess", { title: result.importedBook.title })
        );
      } else if (auxTotal > 0) {
        options.notifications.success(
          t("importSuccess", {
            title: result.importedBook.title,
            materials: String(matTotal),
            skills: String(skillTotal),
            teams: String(teamTotal),
            presets: String(presetTotal)
          })
        );
      } else {
        options.notifications.success(
          t("importBookOnlySuccess", { title: result.importedBook.title })
        );
      }
      await options.onImported?.(result);
    } catch (error: unknown) {
      const code = getErrorCode(error);
      if (
        code === "local_backup.preview_expired" ||
        code === "local_backup.target_changed"
      ) {
        preview.value = null;
      }
      options.notifications.error(formatError(error, t("importFailed")));
    } finally {
      importing.value = false;
    }
  }

  return {
    preview,
    choosing,
    importing,
    busy,
    selectedMaterialKeys,
    selectedSkillKeys,
    selectedTeamIds,
    selectedPresetIds,
    conflictPolicy,
    selectedConflictCount,
    isReplaceDanger,
    chooseImportPackage,
    closeImportDialog,
    submitImport
  };
}

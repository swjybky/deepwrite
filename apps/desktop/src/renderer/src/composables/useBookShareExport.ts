import { computed, ref } from "vue";
import { formatBytes } from "@deepwrite/shared";
import type {
  BookShareScope,
  BookShareWorkKind
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { registerFeatureMessages } from "../i18n";
import bookShareZh from "../i18n/messages/components/bookShare/zh-CN";
import bookShareEn from "../i18n/messages/components/bookShare/en-US";
import { formatError } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import type { ExportOption } from "../components/export/ExportOptionCards.vue";

export type ExportCategory = "publish" | "share";

export function useBookShareExport() {
  const shareT = registerFeatureMessages("components.bookShare", {
    "zh-CN": bookShareZh,
    "en-US": bookShareEn
  });

  const exportCategory = ref<ExportCategory>("publish");
  const shareScope = ref<BookShareScope>("book");
  const shareSubmitting = ref(false);

  const exportCategoryOptions = computed<ExportOption<ExportCategory>[]>(() => [
    {
      id: "publish",
      label: shareT("publishExport"),
      description: shareT("publishExportDesc"),
      icon: "file"
    },
    {
      id: "share",
      label: shareT("migrationShare"),
      description: shareT("migrationShareDesc"),
      icon: "archive"
    }
  ]);

  function resetShareState(): void {
    exportCategory.value = "publish";
    shareScope.value = "book";
  }

  async function submitShareExport(
    kind: BookShareWorkKind,
    bookId: string
  ): Promise<boolean> {
    const api = deepwriteApi()?.bookShare;
    if (!api) {
      uiMessage.warning(shareT("unavailableInBrowser"));
      return false;
    }
    if (shareSubmitting.value) return false;
    shareSubmitting.value = true;
    try {
      const result = await api.export({
        kind,
        bookId,
        scope: shareScope.value
      });
      if (!result) return false;
      const size = formatBytes(result.archiveBytes);
      if (result.scope === "all") {
        uiMessage.success(
          shareT("exportAllSuccess", {
            title: result.bookTitle,
            size,
            materials: String(result.materialCount),
            skills: String(result.skillCount),
            teams: String(result.teamCount),
            presets: String(result.presetCount)
          })
        );
      } else {
        uiMessage.success(
          shareT("exportBookSuccess", {
            title: result.bookTitle,
            size
          })
        );
      }
      return true;
    } catch (error: unknown) {
      uiMessage.error(formatError(error, shareT("exportFailed")));
      return false;
    } finally {
      shareSubmitting.value = false;
    }
  }

  return {
    shareT,
    exportCategory,
    shareScope,
    shareSubmitting,
    exportCategoryOptions,
    resetShareState,
    submitShareExport
  };
}

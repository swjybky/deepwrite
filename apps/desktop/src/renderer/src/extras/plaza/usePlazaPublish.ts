import { computed, ref, shallowRef } from "vue";
import {
  PLAZA_EXPERIENCE_MAX_CHARACTERS,
  PLAZA_OVERVIEW_MAX_LENGTH,
  plazaCharacterCount,
  type DwPresetListResult,
  type PlazaContentType,
  type PlazaPublication,
  type PlazaSummary,
  type PlazaWorkspaceType
} from "@deepwrite/contracts/renderer";
import type { ManualRevisionBook } from "../../composables/manualRevisionUiBridge";
import { uiMessage } from "../../ui-feedback";
import { marketplaceAccountError } from "../../utils/marketplaceAccountError";
import { plazaT as t } from "./plazaLabels";
import type { PlazaPageApi } from "./usePlaza";

export interface PlazaPublishOptions {
  contentType: PlazaContentType;
  api(): PlazaPageApi | undefined;
  books(): readonly ManualRevisionBook[];
  onSubmitted(): Promise<void>;
}

const bookKey = ({ workspace, bookId }: ManualRevisionBook) =>
  `${workspace}:${bookId}`;

export function usePlazaPublish(options: PlazaPublishOptions) {
  const editing = shallowRef<PlazaSummary | null>(null);
  /** A local preset id, or the book an experience is copied from. */
  const source = ref("");
  const title = ref("");
  const overview = ref("");
  const workspaceType = ref<PlazaWorkspaceType | "">("");
  const content = ref("");
  const pending = ref(false);
  const loaded = ref(false);
  const presets = shallowRef<DwPresetListResult["presets"]>([]);
  const books = shallowRef<
    readonly (ManualRevisionBook & { characters: number })[]
  >([]);
  const characters = computed(() => plazaCharacterCount(content.value));
  const sourceOptions = computed(() =>
    options.contentType === "dw_preset"
      ? presets.value.map((preset) => ({
          value: preset.id,
          label: preset.name,
          description: t("modeCount", { count: preset.modeCount })
        }))
      : books.value.map((book) => ({
          value: bookKey(book),
          label: book.title,
          description: [
            book.tag,
            t("characterCount", { count: book.characters })
          ]
            .filter(Boolean)
            .join(" · ")
        }))
  );

  function fail(error: unknown, fallback: string): void {
    uiMessage.error(marketplaceAccountError(error, fallback));
  }

  async function loadSources(): Promise<void> {
    const api = options.api();
    if (!api) return;
    try {
      if (options.contentType === "dw_preset") {
        presets.value = (await api.dwPreset.list()).presets;
      } else {
        const all = options.books();
        const summaries = all.length
          ? await api.manualRevisions.summarizeBooks({
              books: all.map(({ workspace, bookId }) => ({ workspace, bookId }))
            })
          : [];
        const lengths = new Map(
          summaries.map((item) => [
            `${item.workspace}:${item.bookId}`,
            item.experienceCharacters
          ])
        );
        books.value = all.flatMap((book) => {
          const length = lengths.get(bookKey(book)) ?? 0;
          return length > 0 ? [{ ...book, characters: length }] : [];
        });
      }
    } catch (error) {
      fail(
        error,
        t(
          options.contentType === "dw_preset"
            ? "readPresetsFailed"
            : "readExperienceFailed"
        )
      );
    } finally {
      loaded.value = true;
    }
  }

  async function selectSource(value: string): Promise<void> {
    if (options.contentType === "dw_preset") {
      const previous = presets.value.find(({ id }) => id === source.value);
      const next = presets.value.find(({ id }) => id === value);
      if (!next) return;
      source.value = value;
      if (!title.value.trim() || title.value === previous?.name)
        title.value = next.name;
      if (!overview.value.trim() || overview.value === previous?.description)
        overview.value = next.description.slice(0, PLAZA_OVERVIEW_MAX_LENGTH);
      return;
    }
    const api = options.api();
    const book = books.value.find((item) => bookKey(item) === value);
    if (!api || !book) return;
    source.value = value;
    try {
      const { workspace, bookId } = book;
      const document = await api.manualRevisions.readExperience({
        workspace,
        bookId
      });
      if (source.value !== value) return;
      content.value = document.content;
      workspaceType.value = workspace;
    } catch (error) {
      fail(error, t("readExperienceFailed"));
    }
  }

  function reset(): void {
    editing.value = null;
    source.value = "";
    title.value = "";
    overview.value = "";
    workspaceType.value = "";
    content.value = "";
  }

  /** An experience is edited in place; a preset is picked again. */
  async function startEdit(item: PlazaSummary): Promise<boolean> {
    let published = "";
    if (item.contentType === "experience") {
      try {
        const detail = await options.api()?.plaza.detail({
          contentType: item.contentType,
          id: item.id,
          mine: true
        });
        if (detail?.contentType !== "experience") return false;
        item = detail;
        published = detail.content;
      } catch (error) {
        fail(error, t("detailFailed"));
        return false;
      }
    }
    reset();
    editing.value = item;
    title.value = item.title;
    overview.value = item.overview;
    if (item.contentType === "experience") {
      workspaceType.value = item.workspaceType;
      content.value = published;
    } else
      source.value =
        presets.value.find(({ name }) => name === item.title)?.id ?? "";
    return true;
  }

  /** Null after telling the author what is missing. */
  function publication(): PlazaPublication | null {
    const warn = (message: string) => {
      uiMessage.warning(message);
      return null;
    };
    const base = {
      title: title.value.trim(),
      overview: overview.value.trim()
    };
    if (options.contentType === "dw_preset") {
      if (!source.value) return warn(t("selectPresetFirst"));
      if (!base.title) return warn(t("enterName"));
      return { ...base, contentType: "dw_preset", presetId: source.value };
    }
    if (!workspaceType.value) return warn(t("selectTypeFirst"));
    if (!base.title) return warn(t("enterName"));
    if (!content.value.trim()) return warn(t("enterContent"));
    if (characters.value > PLAZA_EXPERIENCE_MAX_CHARACTERS)
      return warn(
        t("contentTooLong", {
          limit: PLAZA_EXPERIENCE_MAX_CHARACTERS.toLocaleString()
        })
      );
    return {
      ...base,
      contentType: "experience",
      workspaceType: workspaceType.value,
      content: content.value
    };
  }

  async function submit(): Promise<void> {
    const api = options.api();
    if (!api || pending.value) return;
    const input = publication();
    if (!input) return;
    const current = editing.value;
    pending.value = true;
    try {
      if (current)
        await api.plaza.update({
          id: current.id,
          version: current.version,
          publication: input
        });
      else await api.plaza.publish(input);
      uiMessage.success(t("submittedForReview"));
      reset();
      await options.onSubmitted();
    } catch (error) {
      fail(error, t("submitFailed"));
      // After a version conflict the form stays, based on the newer version.
      if (current)
        editing.value = await api.plaza
          .detail({
            contentType: current.contentType,
            id: current.id,
            mine: true
          })
          .catch(() => current);
    } finally {
      pending.value = false;
    }
  }

  return {
    contentType: options.contentType,
    editing,
    source,
    title,
    overview,
    workspaceType,
    content,
    characters,
    pending,
    loaded,
    sourceOptions,
    loadSources,
    selectSource,
    reset,
    startEdit,
    submit
  };
}

export type PlazaPublishController = ReturnType<typeof usePlazaPublish>;

import { computed, ref } from "vue";
import type {
  CatalogSnapshot,
  DeepWriteApi,
  MarketplaceContentRef,
  MarketplaceContentType,
  MarketplaceLibraryType,
  MarketplacePublishEntry,
  MarketplacePublishGroupLibrary,
  MarketplacePublishInput,
  MarketplaceSkillKind,
  MarketplaceSkillStage
} from "@deepwrite/contracts/renderer";
import type { PopupSelectOption } from "../../types/popupSelect";
import { uiMessage } from "../../ui-feedback";
import {
  formatMarketplacePublishEmptyContentMessage,
  loadMarketplacePublishLibraryContent,
  loadMarketplacePublishLibraryOverview,
  loadMarketplacePublishSkillContent,
  skillLibraryPublishSource,
  type MarketplacePublishDocumentReader
} from "../../utils/marketplacePublishContent";
import type { PlazaAccount } from "../plaza/shell/usePlazaAccount";
import {
  skillKindLabel,
  skillPlazaError,
  skillPlazaT as t
} from "./skillMarketplaceLabels";

export interface SkillPublishOptions {
  api():
    | {
        marketplace: Pick<
          DeepWriteApi["marketplace"],
          "myDetail" | "publish" | "update"
        >;
        catalog?: Pick<DeepWriteApi["catalog"], "readDocument">;
      }
    | undefined;
  account: Pick<PlazaAccount, "failed">;
  catalog(): CatalogSnapshot | null;
  onSubmitted(): Promise<void> | void;
}

const SKILL_SEPARATOR = "\u0000";

export function useSkillPublish(options: SkillPublishOptions) {
  const type = ref<MarketplaceContentType>("skill");
  const sourceId = ref("");
  const title = ref("");
  const overview = ref("");
  const kind = ref<MarketplaceSkillKind>("other");
  /** Kept from skills published before a skill lost its own kind. */
  const legacySkillKind = ref<MarketplaceSkillKind>();
  const libraryType = ref<MarketplaceLibraryType>("short");
  const stageId = ref<MarketplaceSkillStage>("draft");
  const body = ref("");
  const entries = ref<MarketplacePublishEntry[]>([]);
  const groupLibraries = ref<MarketplacePublishGroupLibrary[]>([]);
  /** Members of an edited group; local groups use `groupLibraries`. */
  const groupItems = ref<(MarketplaceContentRef & { title: string })[]>([]);
  const editing = ref<(MarketplaceContentRef & { title: string }) | null>(null);
  const pending = ref(false);
  const sourceLoading = ref(false);
  let loadToken = 0;

  const failed = (error: unknown, fallback: string) =>
    options.account.failed(error, fallback, skillPlazaError);
  const warnEmpty = (titles: string[]) =>
    uiMessage.warning(formatMarketplacePublishEmptyContentMessage(titles));

  const localLibraries = () =>
    (options.catalog()?.skills ?? []).filter(({ isBuiltin }) => !isBuiltin);

  function librariesOfGroup(groupId: string) {
    const snapshot = options.catalog();
    const group = snapshot?.skillGroups.find(({ id }) => id === groupId);
    if (!snapshot || !group) return [];
    return group.memberIds.flatMap((libraryId) => {
      const library = snapshot.skills.find(({ id }) => id === libraryId);
      return library && !library.isBuiltin && library.entries.length > 0
        ? [library]
        : [];
    });
  }

  const sourceOptions = computed<PopupSelectOption[]>(() => {
    if (type.value === "skill")
      return localLibraries().flatMap((library) =>
        library.entries.map((entry) => ({
          value: `${library.id}${SKILL_SEPARATOR}${entry.id}`,
          label: entry.title,
          ...(library.isUnbound ? {} : { description: library.title })
        }))
      );
    if (type.value === "library")
      return localLibraries()
        .filter((library) => !library.isUnbound && library.entries.length > 0)
        .map((library) => ({
          value: library.id,
          label: library.title,
          description: t("valueValueValueSkills", {
            arg0: library.customTag ?? skillKindLabel(library.skillKind),
            arg2: library.entries.length
          })
        }));
    return (options.catalog()?.skillGroups ?? []).flatMap((group) => {
      const libraries = librariesOfGroup(group.id);
      if (libraries.length === 0 || libraries.length !== group.memberIds.length)
        return [];
      return [
        {
          value: group.id,
          label: group.title,
          description: t("valueSkillLibrariesValueSkills", {
            arg0: libraries.length,
            arg1: libraries.reduce(
              (total, library) => total + library.entries.length,
              0
            )
          })
        }
      ];
    });
  });

  function reset(nextType: MarketplaceContentType = type.value): void {
    editing.value = null;
    loadToken += 1;
    sourceLoading.value = false;
    type.value = nextType;
    sourceId.value = "";
    title.value = "";
    overview.value = "";
    kind.value = "other";
    legacySkillKind.value = undefined;
    libraryType.value = "short";
    stageId.value = "draft";
    body.value = "";
    entries.value = [];
    groupLibraries.value = [];
    groupItems.value = [];
  }

  function documentReader(): MarketplacePublishDocumentReader | null {
    const reader = options.api()?.catalog;
    if (reader?.readDocument) return reader;
    uiMessage.warning(t("thisEnvironmentCannotReadLocalSkillContent"));
    return null;
  }

  async function readGroup(
    reader: MarketplacePublishDocumentReader,
    groupId: string
  ) {
    const loaded = await Promise.all(
      librariesOfGroup(groupId).map((library) =>
        loadMarketplacePublishLibraryContent(
          reader,
          skillLibraryPublishSource(library)
        )
      )
    );
    return {
      emptyTitles: loaded.flatMap((library) => library.emptyTitles),
      libraries: loaded.map((library) => ({
        title: library.title,
        overview: library.overview,
        kind: library.kind,
        libraryType: library.libraryType,
        entries: library.entries
      }))
    };
  }

  async function selectSource(value: string): Promise<void> {
    sourceId.value = value;
    const token = ++loadToken;
    const reader = documentReader();
    if (!reader) return;
    sourceLoading.value = true;
    try {
      if (type.value === "skill") {
        const [libraryId, entryId] = value.split(SKILL_SEPARATOR);
        const library = localLibraries().find(({ id }) => id === libraryId);
        const entry = library?.entries.find(({ id }) => id === entryId);
        if (!library || !entry) return;
        title.value = entry.title;
        libraryType.value = library.skillType;
        stageId.value = entry.stageId;
        const [libraryOverview, content] = await Promise.all([
          loadMarketplacePublishLibraryOverview(reader, library.id),
          loadMarketplacePublishSkillContent(reader, library.id, entry.id)
        ]);
        if (token !== loadToken) return;
        overview.value = libraryOverview;
        body.value = content;
        if (!content.trim()) warnEmpty([entry.title]);
        return;
      }
      if (type.value === "group") {
        const group = options
          .catalog()
          ?.skillGroups.find(({ id }) => id === value);
        if (!group) return;
        title.value = group.title;
        overview.value = "";
        const loaded = await readGroup(reader, group.id);
        if (token !== loadToken) return;
        groupLibraries.value = loaded.libraries;
        if (loaded.emptyTitles.length > 0) warnEmpty(loaded.emptyTitles);
        return;
      }
      const library = localLibraries().find(({ id }) => id === value);
      if (!library) return;
      title.value = library.title;
      kind.value = library.skillKind;
      libraryType.value = library.skillType;
      const loaded = await loadMarketplacePublishLibraryContent(
        reader,
        skillLibraryPublishSource(library)
      );
      if (token !== loadToken) return;
      overview.value = loaded.overview;
      entries.value = loaded.entries;
      if (loaded.emptyTitles.length > 0) warnEmpty(loaded.emptyTitles);
    } catch (error) {
      if (token !== loadToken) return;
      uiMessage.error(
        skillPlazaError(error, t("couldNotReadLocalSkillContent"))
      );
    } finally {
      if (token === loadToken) sourceLoading.value = false;
    }
  }

  /** Reads local content the first selection could not; false stops the submit. */
  async function hydrate(): Promise<boolean> {
    if (editing.value) return true;
    const reader = documentReader();
    if (!reader) return false;
    if (type.value === "skill") {
      if (body.value.trim()) return true;
      const [libraryId, entryId] = sourceId.value.split(SKILL_SEPARATOR);
      if (!libraryId || !entryId) {
        uiMessage.warning(t("selectAndConfirmTheLocalSkillContentToPublish"));
        return false;
      }
      body.value = await loadMarketplacePublishSkillContent(
        reader,
        libraryId,
        entryId
      );
      if (!overview.value.trim())
        overview.value = await loadMarketplacePublishLibraryOverview(
          reader,
          libraryId
        );
      return true;
    }
    if (type.value === "library") {
      const library = localLibraries().find(({ id }) => id === sourceId.value);
      if (!library) {
        uiMessage.warning(t("selectALocalLibraryThatIsNotBuiltIn"));
        return false;
      }
      if (
        entries.value.length > 0 &&
        entries.value.every((entry) => entry.content.trim()) &&
        overview.value.trim()
      )
        return true;
      const loaded = await loadMarketplacePublishLibraryContent(
        reader,
        skillLibraryPublishSource(library)
      );
      overview.value = loaded.overview;
      entries.value = loaded.entries;
      if (loaded.emptyTitles.length === 0) return true;
      warnEmpty(loaded.emptyTitles);
      return false;
    }
    if (librariesOfGroup(sourceId.value).length === 0) {
      uiMessage.warning(t("selectALocalSkillGroupContainingLibrariesThatAre"));
      return false;
    }
    const loaded = await readGroup(reader, sourceId.value);
    groupLibraries.value = loaded.libraries;
    if (loaded.emptyTitles.length === 0) return true;
    warnEmpty(loaded.emptyTitles);
    return false;
  }

  /** Null after telling the author what is missing. */
  function publication(): MarketplacePublishInput | null {
    const warn = (message: string) => {
      uiMessage.warning(message);
      return null;
    };
    const emptyTitles = (list: MarketplacePublishEntry[]) =>
      list.filter(({ content }) => !content.trim()).map((entry) => entry.title);
    const base = {
      title: title.value.trim(),
      overview: overview.value.trim()
    };
    if (!base.title) return warn(t("enterAPublicationTitle"));
    if (type.value === "skill") {
      if (!body.value.trim())
        return warn(t("selectAndConfirmTheLocalSkillContentToPublish"));
      return {
        contentType: "skill",
        ...base,
        ...(legacySkillKind.value ? { kind: legacySkillKind.value } : {}),
        libraryType: libraryType.value,
        stageId: stageId.value,
        content: body.value
      };
    }
    if (type.value === "library") {
      if (entries.value.length === 0)
        return warn(t("selectALocalLibraryThatIsNotBuiltIn"));
      const empty = emptyTitles(entries.value);
      if (empty.length > 0)
        return warn(formatMarketplacePublishEmptyContentMessage(empty));
      return {
        contentType: "library",
        ...base,
        kind: kind.value,
        libraryType: libraryType.value,
        entries: entries.value.map((entry) => ({
          stageId: entry.stageId,
          title: entry.title,
          content: entry.content
        }))
      };
    }
    if (groupLibraries.value.length > 0) {
      const empty = groupLibraries.value.flatMap((library) =>
        emptyTitles(library.entries)
      );
      if (empty.length > 0)
        return warn(formatMarketplacePublishEmptyContentMessage(empty));
      if (groupLibraries.value.some((library) => library.entries.length === 0))
        return warn(t("aLibraryInThisGroupHasNoPublishableContent"));
      return {
        contentType: "group",
        ...base,
        libraries: groupLibraries.value.map((library) => ({
          title: library.title,
          overview: library.overview,
          kind: library.kind,
          libraryType: library.libraryType,
          entries: library.entries.map((entry) => ({ ...entry }))
        }))
      };
    }
    if (groupItems.value.length === 0)
      return warn(t("selectALocalSkillGroupContainingLibrariesThatAre"));
    return {
      contentType: "group",
      ...base,
      items: groupItems.value.map(({ contentType, id }) => ({
        contentType,
        id
      }))
    };
  }

  async function submit(): Promise<void> {
    const api = options.api();
    if (!api || pending.value || sourceLoading.value) return;
    pending.value = true;
    try {
      if (!(await hydrate())) return;
      const content = publication();
      if (!content) return;
      if (editing.value) {
        await api.marketplace.update({ id: editing.value.id, content });
        uiMessage.success(t("changesSubmittedTheContentIsPendingReviewAgain"));
      } else {
        const published = await api.marketplace.publish(content);
        if (!published.enabled)
          uiMessage.warning(t("contentSubmittedButEnableFailed"));
        else
          uiMessage.success(
            published.status === "published"
              ? t("enabledThisContentWillAppearInTheMarketplace")
              : t("contentSubmittedForReview")
          );
      }
      reset(content.contentType);
      await options.onSubmitted();
    } catch (error) {
      await failed(error, t("couldNotSubmitContent"));
    } finally {
      pending.value = false;
    }
  }

  /** Published content is edited in place; resolves to false when unreadable. */
  async function startEdit({
    contentType,
    id
  }: MarketplaceContentRef): Promise<boolean> {
    const api = options.api();
    if (!api) return false;
    try {
      const owned = await api.marketplace.myDetail({ contentType, id });
      reset(owned.contentType);
      editing.value = {
        contentType: owned.contentType,
        id: owned.id,
        title: owned.title
      };
      title.value = owned.title;
      overview.value = owned.overview;
      if (owned.contentType === "skill") {
        legacySkillKind.value = owned.kind;
        libraryType.value = owned.libraryType;
        stageId.value = owned.stageId;
        body.value = owned.content;
      } else if (owned.contentType === "library") {
        kind.value = owned.kind;
        libraryType.value = owned.libraryType;
        entries.value = owned.skills.map((skill) => ({
          stageId: skill.stageId,
          title: skill.title,
          content: skill.content
        }));
      } else {
        groupItems.value = owned.items.map((item) => ({
          contentType: item.contentType,
          id: item.id,
          title: item.title
        }));
      }
      return true;
    } catch (error) {
      await failed(error, t("couldNotLoadContentForEditing"));
      return false;
    }
  }

  return {
    type,
    sourceId,
    title,
    overview,
    stageId,
    body,
    entries,
    groupLibraries,
    groupItems,
    editing,
    pending,
    sourceLoading,
    sourceOptions,
    reset,
    selectSource,
    submit,
    startEdit
  };
}

export type SkillPublishController = ReturnType<typeof useSkillPublish>;

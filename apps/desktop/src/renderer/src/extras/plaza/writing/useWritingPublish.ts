import { computed, reactive, ref, shallowRef } from "vue";
import {
  PLAZA_WRITING_MAX_CHARACTERS,
  plazaCharacterCount,
  type PlazaApi,
  type PlazaModelProvider,
  type PlazaWritingContent,
  type PlazaWritingDetail
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../../ui-feedback";
import { marketplaceAccountError } from "../../../utils/marketplaceAccountError";
import { plazaT } from "../plazaLabels";
import { writingT as t } from "./writingLabels";

/** The provider choice that lets the author type a model name. */
export const CUSTOM_PROVIDER = "__custom__";

export function useWritingPublish(options: {
  api(): PlazaApi | undefined;
  onPublished(): void;
  /** The item to edit cannot be read. */
  onUnavailable(): void;
}) {
  const editing = shallowRef<PlazaWritingDetail | null>(null);
  const providers = shallowRef<readonly PlazaModelProvider[]>([]);
  const loading = ref(false);
  const pending = ref(false);
  const draft = reactive({
    title: "",
    overview: "",
    body: "",
    provider: "",
    modelId: "",
    customModel: "",
    level: ""
  });

  const locked = computed(() => editing.value?.contentLocked === true);
  const custom = computed(() => draft.provider === CUSTOM_PROVIDER);
  const models = computed(
    () => providers.value.find(({ id }) => id === draft.provider)?.models ?? []
  );
  const levels = computed(
    () =>
      models.value.find(({ id }) => id === draft.modelId)?.thinkingLevels ?? []
  );
  const characters = computed(() => plazaCharacterCount(draft.body));

  function setProvider(provider: string): void {
    if (provider === draft.provider) return;
    Object.assign(draft, { provider, modelId: "", level: "" });
  }
  function setModel(modelId: string): void {
    if (modelId === draft.modelId) return;
    Object.assign(draft, { modelId, level: "" });
  }

  /** A model or level the site no longer offers has to be chosen again. */
  function fill(item: PlazaWritingDetail): void {
    const { modelId, model, thinkingLevel } = item.writing;
    const provider = modelId
      ? (providers.value.find((entry) =>
          entry.models.some(({ id }) => id === modelId)
        )?.id ?? "")
      : CUSTOM_PROVIDER;
    Object.assign(draft, {
      title: item.title,
      overview: item.overview,
      body: item.body,
      provider,
      modelId: provider ? modelId : "",
      customModel: modelId ? "" : model
    });
    const offered =
      custom.value ||
      (levels.value.length > 0 && thinkingLevel === "default") ||
      levels.value.includes(thinkingLevel);
    draft.level = offered ? thinkingLevel : "";
  }

  async function readOwn(
    api: PlazaApi,
    id: string
  ): Promise<PlazaWritingDetail | null> {
    const item = await api.detail({
      contentType: "writing_sample",
      id,
      mine: true
    });
    return item.contentType === "writing_sample" ? item : null;
  }

  async function open(id?: string): Promise<void> {
    const api = options.api();
    if (!api) return;
    loading.value = true;
    try {
      const listed = api.writingModels().catch((error: unknown) => {
        uiMessage.error(marketplaceAccountError(error, t("modelsFailed")));
        return [];
      });
      const item = id ? await readOwn(api, id) : null;
      providers.value = await listed;
      if (item) {
        editing.value = item;
        fill(item);
      }
    } catch (error) {
      uiMessage.error(marketplaceAccountError(error, plazaT("detailFailed")));
      options.onUnavailable();
    } finally {
      loading.value = false;
    }
  }

  function modelProblem(): string {
    if (custom.value) return draft.customModel.trim() ? "" : t("enterModel");
    if (!draft.modelId) return t("chooseModel");
    return levels.value.length && !draft.level ? t("chooseLevel") : "";
  }
  /** What keeps the form from being submitted, or an empty string. */
  function problem(): string {
    if (!draft.title.trim()) return t("enterTitle");
    if (locked.value) return "";
    const model = modelProblem();
    if (model) return model;
    if (!draft.body.trim()) return t("enterBody");
    return characters.value > PLAZA_WRITING_MAX_CHARACTERS
      ? t("bodyTooLong", {
          limit: PLAZA_WRITING_MAX_CHARACTERS.toLocaleString()
        })
      : "";
  }
  function sample(): PlazaWritingContent {
    const thinkingLevel = draft.level.trim();
    return {
      body: draft.body,
      ...(custom.value
        ? { customModel: draft.customModel.trim() }
        : { modelId: draft.modelId }),
      ...(thinkingLevel ? { thinkingLevel } : {})
    };
  }

  async function submit(): Promise<void> {
    const api = options.api();
    if (!api || pending.value || loading.value) return;
    const warning = problem();
    if (warning) {
      uiMessage.warning(warning);
      return;
    }
    const base = {
      contentType: "writing_sample",
      title: draft.title.trim(),
      overview: draft.overview.trim()
    } as const;
    const current = editing.value;
    pending.value = true;
    try {
      if (current)
        await api.update({
          id: current.id,
          version: current.version,
          publication: locked.value ? base : { ...base, sample: sample() }
        });
      else await api.publish({ ...base, sample: sample() });
      uiMessage.success(plazaT("submittedForReview"));
      options.onPublished();
    } catch (error) {
      uiMessage.error(marketplaceAccountError(error, plazaT("submitFailed")));
      // The text stays, based on the newer version or on a fresh approval.
      if (current)
        editing.value =
          (await readOwn(api, current.id).catch(() => null)) ?? current;
    } finally {
      pending.value = false;
    }
  }

  return {
    editing,
    providers,
    loading,
    pending,
    draft,
    locked,
    custom,
    models,
    levels,
    characters,
    setProvider,
    setModel,
    open,
    submit
  };
}

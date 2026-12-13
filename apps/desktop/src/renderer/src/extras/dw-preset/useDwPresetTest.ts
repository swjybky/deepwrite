import {
  isNonChatExtrasModelAllowed,
  type DwPreset,
  type DwPresetLocale,
  type DwPresetSample,
  type DwPresetTestRunResult,
  type ModelConfig,
  type ThinkingLevel
} from "@deepwrite/contracts/renderer";
import { createId } from "@deepwrite/shared";
import { computed, onScopeDispose, reactive, ref, shallowRef } from "vue";
import { deepwriteApi } from "../../api/deepwrite";
import { locale } from "../../i18n";
import { getErrorPayload } from "../../i18n/errors";
import { dwPresetT as t } from "./dwPresetLabels";
import {
  callVariants,
  describeRunConfig,
  emptyWorldForm,
  previewRequest,
  worldFromSample,
  worldPackFromForm,
  type TestRunSummary,
  type WorldForm
} from "./dwPresetTestRun";

const CANCELLED_CODE = "dwPreset.test_cancelled";

export interface TestRunCard {
  requestId: string;
  summary: TestRunSummary;
  status: "running" | "done" | "stopped" | "failed";
  result?: DwPresetTestRunResult;
  message?: string;
}

export function useDwPresetTest(getPreset: () => DwPreset | null) {
  const api = deepwriteApi()?.dwPreset;
  const modeId = ref("");
  const choices = ref<Record<string, string>>({});
  const world = reactive<WorldForm>(emptyWorldForm());
  const followDefaultModel = ref(true);
  const modelId = ref("");
  const thinkingLevel = ref<ThinkingLevel>("medium");
  const cards = shallowRef<(TestRunCard | undefined)[]>([]);

  const currentMode = computed(() => {
    const preset = getPreset();
    return (
      preset?.modes.find(({ id }) => id === modeId.value) ?? preset?.modes[0]
    );
  });
  const requestLocale = computed<DwPresetLocale>(() => locale.value);
  const preview = computed(() => {
    const preset = getPreset();
    const mode = currentMode.value;
    return preset && mode
      ? previewRequest(
          preset,
          { modeId: mode.id, choices: choices.value, world },
          requestLocale.value
        )
      : null;
  });
  const running = computed(() =>
    cards.value.some((card) => card?.status === "running")
  );
  const finished = computed(() => cards.value[0]?.status === "done");

  function setCard(slot: 0 | 1, card: TestRunCard | undefined): void {
    const next = [...cards.value];
    next[slot] = card;
    if (slot === 0) next.length = 1;
    cards.value = next;
  }

  function patchCard(
    slot: 0 | 1,
    requestId: string,
    patch: Partial<TestRunCard>
  ): void {
    const card = cards.value[slot];
    if (card?.requestId === requestId) setCard(slot, { ...card, ...patch });
  }

  function reset(): void {
    stop();
    modeId.value = "";
    choices.value = {};
    Object.assign(world, emptyWorldForm());
    cards.value = [];
  }

  function setChoice(groupId: string, choice: string): void {
    choices.value = { ...choices.value, [groupId]: choice };
  }

  function setMode(id: string): void {
    modeId.value = id;
    choices.value = {};
  }

  function selectModel(id: string, models: readonly ModelConfig[]): void {
    const model = models.find((item) => item.id === id);
    if (!model || !isNonChatExtrasModelAllowed(model)) return;
    modelId.value = id;
    thinkingLevel.value = model.defaultThinkingLevel;
  }

  function loadSample(sample: DwPresetSample): void {
    Object.assign(world, worldFromSample(sample));
  }

  async function run(
    slot: 0 | 1,
    models: readonly ModelConfig[]
  ): Promise<void> {
    const preset = getPreset();
    const mode = currentMode.value;
    if (!api || !preset || !mode || running.value) return;
    if (slot === 1 && cards.value[0]?.status !== "done") return;
    const requestId = createId("dwtest");
    const model = followDefaultModel.value
      ? undefined
      : models.find(({ id }) => id === modelId.value);
    if (
      !followDefaultModel.value &&
      (!model || !isNonChatExtrasModelAllowed(model))
    )
      return;
    setCard(slot, {
      requestId,
      status: "running",
      summary: describeRunConfig(
        preset,
        mode.id,
        choices.value,
        model?.label ?? t("followDefaultModel")
      )
    });
    try {
      const result = await api.testRun({
        requestId,
        preset,
        mode: mode.id,
        variants: callVariants(choices.value),
        world: worldPackFromForm(world),
        ...(model
          ? { modelId: model.id, thinkingLevel: thinkingLevel.value }
          : {}),
        locale: requestLocale.value
      });
      patchCard(slot, requestId, { status: "done", result });
    } catch (error: unknown) {
      const payload = getErrorPayload(error);
      if (payload?.code === CANCELLED_CODE)
        patchCard(slot, requestId, { status: "stopped" });
      else
        patchCard(slot, requestId, {
          status: "failed",
          message: payload?.message || t("testFailed")
        });
    }
  }

  function stop(): void {
    for (const [slot, card] of cards.value.entries())
      if (card?.status === "running") {
        void api?.cancelTestRun({ requestId: card.requestId }).catch(() => {});
        patchCard(slot as 0 | 1, card.requestId, { status: "stopped" });
      }
  }

  onScopeDispose(stop);

  return {
    available: Boolean(api),
    modeId,
    choices,
    world,
    followDefaultModel,
    modelId,
    thinkingLevel,
    cards,
    currentMode,
    preview,
    running,
    finished,
    reset,
    setMode,
    setChoice,
    selectModel,
    loadSample,
    run,
    stop
  };
}

export type DwPresetTest = ReturnType<typeof useDwPresetTest>;

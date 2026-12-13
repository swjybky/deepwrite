import type {
  DecompositionModelSelection,
  DecompositionModelsInput,
  LongBookDecompositionJob,
  ModelConfig
} from "@deepwrite/contracts/renderer";
import { extrasModelChoices } from "../../utils/selectableModelSettings";

function selection({
  modelId,
  thinkingLevel
}: DecompositionModelSelection): DecompositionModelSelection {
  return { modelId, thinkingLevel };
}

/** The two model slots are saved together, including during quota failover. */
export function decompositionModelUpdate(
  job: LongBookDecompositionJob,
  models: readonly ModelConfig[]
) {
  const ids = new Set(extrasModelChoices(models).available.map(({ id }) => id));
  const allowed = ({ modelId }: DecompositionModelSelection) =>
    ids.has(modelId);
  const current = job.models;
  // A completed reading phase is locked. Its original snapshot must round-trip unchanged.
  const readingDone = !["prepare_target", "read"].includes(job.phase);
  const needsReading = !readingDone && !allowed(current.reading);
  const needsIntegration = !allowed(current.integration);
  const readingFallbacks = (current.readingFallbacks ?? []).filter(
    (item) => readingDone || allowed(item)
  );
  const integrationFallbacks = (current.integrationFallbacks ?? []).filter(
    allowed
  );

  function replace(
    slot: "reading" | "integration",
    primary: DecompositionModelSelection,
    fallbacks: readonly DecompositionModelSelection[]
  ): DecompositionModelsInput {
    const both = needsReading && needsIntegration;
    const reading = selection(
      slot === "reading" || both ? primary : current.reading
    );
    const integration = selection(
      slot === "integration" || both ? primary : current.integration
    );
    const nextReading = (slot === "reading" ? fallbacks : readingFallbacks)
      .filter((item) => item.modelId !== reading.modelId)
      .map(selection);
    const nextIntegration = (
      slot === "integration" ? fallbacks : integrationFallbacks
    )
      .filter((item) => item.modelId !== integration.modelId)
      .map(selection);
    return {
      reading,
      integration,
      ...(nextReading.length ? { readingFallbacks: nextReading } : {}),
      ...(nextIntegration.length
        ? { integrationFallbacks: nextIntegration }
        : {})
    };
  }
  return {
    needsReading,
    needsIntegration,
    readingFallbacks,
    integrationFallbacks,
    replace
  };
}

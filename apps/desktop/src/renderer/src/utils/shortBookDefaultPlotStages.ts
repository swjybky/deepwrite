import type {
  CreateScriptBookInput,
  CreateShortBookInput,
  CreativePlotStage,
  WorkspaceAgentSettings
} from "@deepwrite/contracts";

type ShortOrScriptBookInput =
  | ({ workspaceType: "short" } & CreateShortBookInput)
  | ({ workspaceType: "script" } & CreateScriptBookInput);

export function withShortBookDefaultPlotStages<
  Input extends ShortOrScriptBookInput
>(
  input: Input,
  settings: readonly WorkspaceAgentSettings[],
  plotStages: readonly CreativePlotStage[]
): Input {
  if (
    input.workspaceType !== "short" ||
    input.defaultPlotStageIds !== undefined
  )
    return input;
  const shortSettings = settings.find(
    (candidate) => candidate.workspaceType === "short"
  );
  return {
    ...input,
    defaultPlotStageIds: resolveShortPlotStages(
      plotStages,
      shortSettings?.defaultPlotStageIds
    )
  };
}

export function resolveShortPlotStages(
  plotStages: readonly CreativePlotStage[],
  configuredIds: readonly string[] = []
): string[] {
  const selected = new Set(configuredIds);
  const ids = plotStages
    .filter(({ id }) => selected.has(id))
    .map(({ id }) => id);
  return ids.length ? ids : [plotStages[0]?.id ?? "plot_design"];
}

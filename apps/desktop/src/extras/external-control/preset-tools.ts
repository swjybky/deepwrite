import {
  DW_PRESET_TEST_ERROR_CODES,
  DwPresetDeleteResultSchema,
  DwPresetImportedSchema,
  DwPresetListResultSchema,
  DwPresetSchema,
  DwPresetTestRunResultSchema,
  DwPresetTrashResultSchema,
  createEnvelope,
  type CommandEnvelope,
  type DwPreset,
  type DwPresetTestRunResult
} from "@deepwrite/contracts";
import {
  ExternalListPresetsResultSchema,
  ExternalMutationResultSchema,
  ExternalPresetMutationResultSchema,
  ExternalPresetTestResultSchema,
  type ExternalListPresetsInput,
  type ExternalManagePresetInput,
  type ExternalMutationResult,
  type ExternalPresetTestInput,
  type ExternalSavePresetInput
} from "@deepwrite/contracts/external-control";
import { randomUUID } from "node:crypto";
import { getWorkBindings } from "./book-settings-tools";
import { assertPresetContentEdit } from "./virtual-directory-content";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  requireField,
  runCommand,
  type MutationContext
} from "./mutation-client";

/** Preset trash items live in the preset library, not the external trash. */
export const PRESET_TRASH_PREFIX = "preset:";
const TEST_HISTORY = 20;

export function assertPresetsEnabled(
  context: Pick<MutationContext, "generalSettings">
): void {
  if (context.generalSettings().experimentalDwPreset !== true)
    throw new ExternalControlError(
      "external.invalid_input",
      "DW 预设尚未启用。请让用户在 DeepWrite 的设置 →「DW 预设」里打开「启用 DW 预设」后再试。"
    );
}

export function presetRevision(preset: Pick<DwPreset, "version">): string {
  return String(preset.version);
}

/** Presets are large, so agents get the exact field rather than a refusal. */
export function parsePreset(value: unknown): DwPreset {
  const parsed = DwPresetSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ExternalControlError(
    "external.invalid_input",
    `预设不合法（${issue?.path.join(".") || "preset"}）：${issue?.message ?? "格式无效"}`
  );
}

export function getPreset(
  context: MutationContext,
  id: string
): Promise<DwPreset> {
  return runCommand(context, "dwPreset.get", { id }, DwPresetSchema);
}

function changed(context: MutationContext, presetId: string): void {
  context.broadcastChange({ domain: "preset", resourceId: presetId });
}

export async function listPresets(
  context: MutationContext,
  input: ExternalListPresetsInput
) {
  assertPresetsEnabled(context);
  const { presets, invalid } = await runCommand(
    context,
    "dwPreset.list",
    {},
    DwPresetListResultSchema
  );
  const selected = input.presetId
    ? await getPreset(context, input.presetId)
    : undefined;
  return ExternalListPresetsResultSchema.parse({
    presets,
    invalid,
    ...(selected
      ? {
          preset: { content: selected, revision: presetRevision(selected) }
        }
      : {})
  });
}

async function prepareTeamSync(context: MutationContext) {
  if (!context.virtualDirectory) return;
  const { directoryBookId, syncBookPreset } = context;
  if (!directoryBookId || !syncBookPreset)
    throw new ExternalControlError(
      "external.invalid_input",
      "缺少映射书籍或团队同步服务。"
    );
  const { type } = await getWorkBindings(context, { workId: directoryBookId });
  return (saved: DwPreset) => syncBookPreset(directoryBookId, type, saved);
}

export async function savePreset(
  context: MutationContext,
  input: ExternalSavePresetInput
) {
  assertPresetsEnabled(context);
  const current = await getPreset(context, input.presetId);
  if (presetRevision(current) !== input.baseRevision)
    throw new ExternalControlError(
      "external.stale_revision",
      "预设已被修改，这次保存没有生效。请重新读取后，基于最新内容再保存。"
    );
  const preset = parsePreset({
    ...input.preset,
    id: input.presetId,
    version: current.version
  });
  if (context.virtualDirectory) {
    assertNoActiveRun(context);
    if (input.preset.id !== undefined && input.preset.id !== current.id)
      throw new ExternalControlError(
        "external.invalid_input",
        "不能更换预设 ID。"
      );
    assertPresetContentEdit(current, preset);
  }
  const syncTeams = await prepareTeamSync(context);
  const saved = await runCommand(
    context,
    "dwPreset.save",
    { preset },
    DwPresetSchema
  );
  changed(context, saved.id);
  const result = ExternalPresetMutationResultSchema.parse({
    id: saved.id,
    title: saved.name,
    revision: presetRevision(saved)
  });
  if (!syncTeams) return result;
  try {
    const sync = await syncTeams(saved);
    for (const resourceId of sync.teamIds)
      context.broadcastChange({ domain: "agent_team", resourceId });
    return { ...result, teamSync: { status: "synced", ...sync } };
  } catch {
    // The source version is already committed. Never instruct the caller to replay it.
    return {
      ...result,
      teamSync: {
        status: "failed",
        message:
          "预设已保存，但团队副本同步失败。请核对本书团队，用 team update-preset 补更未同步的成员。"
      }
    };
  }
}

async function deletePreset(context: MutationContext, presetId: string) {
  const preset = await getPreset(context, presetId);
  await runCommand(
    context,
    "dwPreset.delete",
    { id: presetId },
    DwPresetDeleteResultSchema
  );
  const { items } = await runCommand(
    context,
    "dwPreset.listTrash",
    {},
    DwPresetTrashResultSchema
  );
  const item = items.find(({ id }) => id === presetId);
  return {
    id: presetId,
    title: preset.name,
    ...(item ? { trashId: `${PRESET_TRASH_PREFIX}${item.fileName}` } : {})
  };
}

export async function managePreset(
  context: MutationContext,
  input: ExternalManagePresetInput
) {
  assertPresetsEnabled(context);
  const run = async () => {
    switch (input.action) {
      case "create":
      case "duplicate": {
        const preset =
          input.action === "create"
            ? await runCommand(
                context,
                "dwPreset.create",
                { name: requireField(input.name, "create", "name") },
                DwPresetSchema
              )
            : await runCommand(
                context,
                "dwPreset.duplicate",
                { id: requireField(input.presetId, "duplicate", "presetId") },
                DwPresetSchema
              );
        return {
          id: preset.id,
          title: preset.name,
          revision: presetRevision(preset)
        };
      }
      case "import": {
        const { preset, renamed } = await runCommand(
          context,
          "dwPreset.importPreset",
          {
            preset: parsePreset(requireField(input.preset, "import", "preset"))
          },
          DwPresetImportedSchema
        );
        return {
          id: preset.id,
          title: preset.name,
          revision: presetRevision(preset),
          renamed
        };
      }
      case "delete":
        return deletePreset(
          context,
          requireField(input.presetId, "delete", "presetId")
        );
    }
  };
  const result = await run();
  changed(context, result.id);
  return ExternalPresetMutationResultSchema.parse(result);
}

export async function listPresetTrash(context: MutationContext) {
  if (context.generalSettings().experimentalDwPreset !== true) return [];
  const { items } = await runCommand(
    context,
    "dwPreset.listTrash",
    {},
    DwPresetTrashResultSchema
  );
  return items.map((item) => ({
    trashId: `${PRESET_TRASH_PREFIX}${item.fileName}`,
    kind: "preset" as const,
    title: item.name,
    deletedAt: item.deletedAt,
    expiresAt: null
  }));
}

export async function restorePresetTrash(
  context: MutationContext,
  trashId: string
): Promise<ExternalMutationResult> {
  assertPresetsEnabled(context);
  const { preset } = await runCommand(
    context,
    "dwPreset.restore",
    { fileName: trashId.slice(PRESET_TRASH_PREFIX.length) },
    DwPresetImportedSchema
  );
  changed(context, preset.id);
  return ExternalMutationResultSchema.parse({
    id: preset.id,
    title: preset.name
  });
}

interface PresetTest {
  presetId: string;
  status: "running" | "completed" | "failed" | "stopped";
  result?: DwPresetTestRunResult;
  error?: string;
}

/** Trial runs outlast one MCP call, so their outcome waits here for get. */
const presetTests = new Map<string, PresetTest>();

function remember(testId: string, test: PresetTest): void {
  presetTests.set(testId, test);
  for (const [id, old] of presetTests) {
    if (presetTests.size <= TEST_HISTORY) break;
    if (old.status !== "running") presetTests.delete(id);
  }
}

function testView(testId: string, test: PresetTest) {
  return ExternalPresetTestResultSchema.parse({ testId, ...test });
}

async function startPresetTest(
  context: MutationContext,
  input: ExternalPresetTestInput
) {
  const presetId = requireField(input.presetId, "start", "presetId");
  const preset = await getPreset(context, presetId);
  const mode = input.mode ?? preset.modes[0]!.id;
  if (!preset.modes.some(({ id }) => id === mode))
    throw new ExternalControlError(
      "external.invalid_input",
      `预设里没有搭配「${mode}」。可用的搭配：${preset.modes.map(({ id, name }) => `${id}（${name}）`).join("、")}。`
    );
  const sample = input.sample
    ? preset.samples.find(({ name }) => name === input.sample)
    : undefined;
  if (input.sample && !sample)
    throw new ExternalControlError(
      "external.invalid_input",
      `预设里没有样例「${input.sample}」。`
    );
  const { name: _name, ...sampleWorld } = sample ?? { name: "", task: "" };
  const world = { ...sampleWorld, ...input.world };
  const testId = `dwtest_ext_${randomUUID()}`;
  const test: PresetTest = { presetId, status: "running" };
  remember(testId, test);
  const language = context.generalSettings().language;
  void context
    .command(
      createEnvelope(
        "dwPreset.testRun",
        {
          requestId: testId,
          preset,
          mode,
          variants: input.variants ?? {},
          world: { ...world, task: world.task ?? "" },
          ...(input.modelId ? { modelId: input.modelId } : {}),
          locale: language === "en-US" ? "en-US" : "zh-CN"
        },
        { id: randomUUID() }
      ) as CommandEnvelope
    )
    .then((outcome) => {
      if (test.status === "stopped") return;
      if (outcome.status === "accepted") {
        test.result = DwPresetTestRunResultSchema.parse(outcome.payload);
        test.status = test.result.ok ? "completed" : "failed";
      } else if (outcome.error.code === DW_PRESET_TEST_ERROR_CODES.cancelled) {
        test.status = "stopped";
      } else {
        test.status = "failed";
        test.error = outcome.error.message.slice(0, 1_000);
      }
    })
    .catch((error: unknown) => {
      test.status = "failed";
      test.error = error instanceof Error ? error.message : "试运行失败。";
    });
  return testView(testId, test);
}

export async function presetTest(
  context: MutationContext,
  input: ExternalPresetTestInput
) {
  assertPresetsEnabled(context);
  if (input.action === "start") return startPresetTest(context, input);
  const testId = requireField(input.testId, input.action, "testId");
  const test = presetTests.get(testId);
  if (!test)
    throw new ExternalControlError(
      "external.not_found",
      "找不到这次试运行，可能已过期或 DeepWrite 已重启。请重新 start。"
    );
  if (input.action === "stop" && test.status === "running") {
    test.status = "stopped";
    await context.command(
      createEnvelope(
        "dwPreset.cancelTestRun",
        { requestId: testId },
        { id: randomUUID() }
      ) as CommandEnvelope
    );
  }
  return testView(testId, test);
}

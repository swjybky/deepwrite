import { restoreStructure } from "./structure-trash";
import { restoreManualRevisionsTrash } from "./manual-revision-tools";
import {
  CatalogDraftSectionSchema,
  WeMediaBookSchema,
  CatalogLibraryEntrySchema,
  CatalogOpenProjectResultSchema,
  LongOpenBookResultSchema,
  MutateAcademicManuscriptResultSchema,
  MysteryOpenBookResultSchema,
  SaveDocumentResultSchema,
  createAcademicSectionDocumentId
} from "@deepwrite/contracts";
import {
  ExternalListTrashResultSchema,
  ExternalMutationResultSchema,
  type ExternalMutationResult,
  type ExternalRestoreTrashItemInput,
  type ExternalTrashRecord
} from "@deepwrite/contracts/external-control";
import { readCore } from "./core-client";
import {
  PRESET_TRASH_PREFIX,
  listPresetTrash,
  restorePresetTrash
} from "./preset-tools";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import {
  availableTeamName,
  createTeam,
  writeTeamSettings
} from "./team-write-tools";
import { trashExpiry } from "./trash-store";
import { readCatalogIndex } from "./work-read-tools";

const FOLDER_MISSING =
  "这个项目的文件夹已不在原位置，无法恢复。请让用户确认文件夹是否被移动。";

export async function listTrash(context: MutationContext) {
  const records = await context.trash.list();
  return ExternalListTrashResultSchema.parse({
    items: [
      ...records.map((record) => ({
        trashId: record.id,
        kind: record.kind,
        title: record.title,
        deletedAt: record.deletedAt,
        expiresAt: trashExpiry(record)
      })),
      ...(context.virtualDirectory ? [] : await listPresetTrash(context))
    ]
  });
}

async function restoreSection(
  context: MutationContext,
  record: Extract<ExternalTrashRecord, { kind: "section" }>
): Promise<ExternalMutationResult> {
  const { bookId, title, body, characterState } = record;
  if (record.structure)
    return restoreStructure(context, record, record.structure);
  const index = await readCatalogIndex(context.core);
  const targetBook = index.books.find(({ id }) => id === bookId);
  if (record.bookType === "wemedia") {
    if (targetBook?.bookType !== "wemedia")
      throw new ExternalControlError(
        "external.not_found",
        "找不到原自媒体文。"
      );
    const created = await runCommand(
      context,
      "catalog.mutateWeMediaStages",
      {
        bookId,
        baseProjectRevision: targetBook.projectRevision,
        mutation: {
          action: "create",
          stageId: record.stageId,
          title,
          description: record.stageDescription ?? title,
          content: body
        }
      },
      WeMediaBookSchema
    );
    context.broadcastChange({ domain: "work", resourceId: bookId });
    return { id: created.stages.at(-1)!.id, title };
  }
  const isAcademic =
    record.bookType === "academic" ||
    targetBook?.bookType === "academic" ||
    record.brief !== undefined ||
    record.state !== undefined;

  if (isAcademic) {
    const validChapterId =
      record.chapterId &&
      targetBook?.bookType === "academic" &&
      targetBook.manuscript.chapters.some((ch) => ch.id === record.chapterId)
        ? record.chapterId
        : undefined;
    const created = await runCommand(
      context,
      "catalog.mutateAcademicManuscript",
      {
        bookId,
        ...(targetBook?.projectRevision !== undefined
          ? { baseProjectRevision: targetBook.projectRevision }
          : {}),
        mutation: {
          type: "create-section",
          title,
          ...(validChapterId ? { chapterId: validChapterId } : {}),
          ...(record.wordCountRequirement
            ? { wordCountRequirement: record.wordCountRequirement }
            : {}),
          briefContent: record.brief ?? "",
          bodyContent: body,
          stateContent: record.state ?? characterState
        }
      },
      MutateAcademicManuscriptResultSchema
    );
    const restoredSection = created.book.manuscript.sections.find(
      ({ id }) => id === created.sectionId
    );
    const bodyDocId =
      restoredSection?.body.id ??
      createAcademicSectionDocumentId(created.sectionId ?? "", "body");
    context.broadcastChange({ domain: "work", resourceId: bookId });
    return { id: bodyDocId, title: restoredSection?.title ?? title };
  }

  const created = await runCommand(
    context,
    "catalog.createDraftSection",
    {
      bookId,
      title,
      ...(record.wordCountRequirement
        ? { wordCountRequirement: record.wordCountRequirement }
        : {})
    },
    CatalogDraftSectionSchema
  );
  for (const [documentId, content] of [
    [created.body.id, body],
    [created.characterState.id, characterState]
  ] as const) {
    await runCommand(
      context,
      "catalog.saveDocument",
      { bookId, documentId, content },
      SaveDocumentResultSchema
    );
  }
  context.broadcastChange({ domain: "work", resourceId: bookId });
  return { id: created.body.id, title };
}

async function restoreEntry(
  context: MutationContext,
  record: Extract<ExternalTrashRecord, { kind: "entry" }>
): Promise<ExternalMutationResult> {
  const { domain, libraryId, title, content, stageId } = record;
  const created = await runCommand(
    context,
    "catalog.createLibraryEntry",
    {
      domain,
      libraryId,
      title,
      content,
      stageId,
      ...(context.virtualDirectory && record.managementScope
        ? { managementScope: record.managementScope }
        : {})
    },
    CatalogLibraryEntrySchema
  );
  context.broadcastChange({ domain: "library", resourceId: libraryId });
  return { id: created.id, title };
}

async function restoreTeam(
  context: MutationContext,
  record: Extract<ExternalTrashRecord, { kind: "team" }>
): Promise<ExternalMutationResult> {
  const restored = await createTeam(
    context,
    record.workspaceType,
    await availableTeamName(context, record.title)
  );
  await writeTeamSettings(context, restored.id ?? "", record.settings);
  context.broadcastChange({
    domain: "agent_team",
    resourceId: restored.id ?? ""
  });
  return restored;
}

async function restoreProject(
  context: MutationContext,
  record: Extract<ExternalTrashRecord, { kind: "project" }>
): Promise<ExternalMutationResult> {
  const { domain, projectDirectory, projectId, title } = record;
  // Opening by path is internal to Main, so this goes straight to Core.
  if (domain === "long") {
    await readCore(
      context.core,
      "long.openAtPath",
      { projectDirectory },
      LongOpenBookResultSchema,
      FOLDER_MISSING
    );
  } else if (domain === "mystery") {
    await readCore(
      context.core,
      "mystery.openAtPath",
      { projectDirectory },
      MysteryOpenBookResultSchema,
      FOLDER_MISSING
    );
  } else {
    await readCore(
      context.core,
      "catalog.openProjectAtPath",
      { domain, projectDirectory },
      CatalogOpenProjectResultSchema,
      FOLDER_MISSING
    );
  }
  context.broadcastChange({
    domain: domain === "material" || domain === "skill" ? "library" : "work",
    resourceId: projectId
  });
  return { id: projectId, title };
}

export async function restoreTrashItem(
  context: MutationContext,
  input: ExternalRestoreTrashItemInput
): Promise<ExternalMutationResult> {
  assertNoActiveRun(context);
  if (input.trashId.startsWith(PRESET_TRASH_PREFIX))
    return restorePresetTrash(context, input.trashId);
  const record = await context.trash.get(input.trashId);
  if (!record) {
    throw new ExternalControlError(
      "external.not_found",
      "找不到这个回收项，可能已恢复或已过期。请用 list_trash 重新确认。"
    );
  }
  const restored =
    record.kind === "section"
      ? await restoreSection(context, record)
      : record.kind === "entry"
        ? await restoreEntry(context, record)
        : record.kind === "team"
          ? await restoreTeam(context, record)
          : record.kind === "manual_revisions"
            ? await restoreManualRevisionsTrash(context, record)
            : await restoreProject(context, record);
  await context.trash.remove(record.id);
  return ExternalMutationResultSchema.parse(restored);
}

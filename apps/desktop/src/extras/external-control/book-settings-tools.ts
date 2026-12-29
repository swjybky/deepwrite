import {
  AgentTeamCatalogSnapshotSchema,
  BookSchema,
  LongListBooksResultSchema,
  LongOpenBookResultSchema,
  LongReadAgentsMdResultSchema,
  LongWorkspaceIndexResultSchema,
  LongWriteAgentsMdInputSchema,
  LongWriteAgentsMdResultSchema,
  MysteryListBooksResultSchema,
  MysteryOpenBookResultSchema,
  MysteryReadAgentsMdResultSchema,
  MysteryWriteAgentsMdInputSchema,
  MysteryWriteAgentsMdResultSchema,
  ReadWritingContextResultSchema,
  WriteWritingContextInputSchema,
  WriteWritingContextResultSchema,
  activeAgentTeams,
  canonicalizeResourceEntryBindings,
  createShortWorkspaceContentRevision,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  materialIdsToByKind,
  skillIdsToByKind,
  withOptionalResourceEntryBindings,
  type AgentTeamCatalogSnapshot,
  type CatalogIndexBook,
  type CatalogIndexSnapshot,
  type LinkedResourceEntriesByLibraryInput,
  type LongBookMetadata,
  type MysteryBookSummary
} from "@deepwrite/contracts";
import {
  ExternalWorkBindingsSchema,
  ExternalWorkContextSchema,
  type ExternalGetWorkBindingsInput,
  type ExternalGetWorkContextInput,
  type ExternalUpdateWorkBindingsInput,
  type ExternalUpdateWorkContextInput,
  type ExternalWorkBindings,
  type ExternalWorkContext
} from "@deepwrite/contracts/external-control";
import { createHash } from "node:crypto";
import { readCore } from "./core-client";
import { ExternalControlError } from "./errors";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import {
  isLongWorkId,
  isMysteryWorkId,
  readCatalogIndex
} from "./work-read-tools";

const NOT_FOUND = "找不到这部作品。请用 list_works 重新确认作品 ID。";

function staleRevision(): never {
  throw new ExternalControlError(
    "external.stale_revision",
    "书籍设置已被修改，请重新读取后再更新。"
  );
}

export async function getWorkContext(
  context: MutationContext,
  { workId }: ExternalGetWorkContextInput
): Promise<ExternalWorkContext> {
  const core = context.core;
  if (isMysteryWorkId(workId)) {
    const { content, revision } = await readCore(
      core,
      "mystery.readAgentsMd",
      { bookId: workId },
      MysteryReadAgentsMdResultSchema,
      NOT_FOUND
    );
    return ExternalWorkContextSchema.parse({
      workId,
      type: "mystery",
      content,
      truncated: false,
      revision
    });
  }
  if (isLongWorkId(workId)) {
    const { content, truncated } = await readCore(
      core,
      "long.readAgentsMd",
      { bookId: workId },
      LongReadAgentsMdResultSchema,
      NOT_FOUND
    );
    return ExternalWorkContextSchema.parse({
      workId,
      type: "long",
      content,
      truncated,
      revision: createShortWorkspaceContentRevision(content)
    });
  }
  const { workspaceType, content, truncated } = await readCore(
    core,
    "catalog.readWritingContext",
    { bookId: workId },
    ReadWritingContextResultSchema,
    NOT_FOUND
  );
  return ExternalWorkContextSchema.parse({
    workId,
    type: workspaceType,
    content,
    truncated,
    revision: createShortWorkspaceContentRevision(content)
  });
}

function validateContextInput(
  schema: { safeParse(input: unknown): { success: boolean } },
  payload: unknown
) {
  if (!schema.safeParse(payload).success) {
    throw new ExternalControlError(
      "external.invalid_input",
      "上下文内容超过当前书型允许的长度，或 revision 不合法。"
    );
  }
}

export async function updateWorkContext(
  context: MutationContext,
  { workId, content, baseRevision }: ExternalUpdateWorkContextInput
): Promise<ExternalWorkContext> {
  assertNoActiveRun(context, [workId]);
  const previous = await getWorkContext(context, { workId });
  if (previous.revision !== baseRevision) staleRevision();
  if (previous.truncated) {
    throw new ExternalControlError(
      "external.invalid_input",
      "当前书籍上下文已截断，不能安全覆盖。请先在 DeepWrite 中整理完整内容。"
    );
  }
  const payload = { bookId: workId, content, expectedRevision: baseRevision };
  assertNoActiveRun(context, [workId]);
  if (previous.type === "mystery") {
    validateContextInput(MysteryWriteAgentsMdInputSchema, payload);
    await runCommand(
      context,
      "mystery.writeAgentsMd",
      payload,
      MysteryWriteAgentsMdResultSchema
    );
  } else if (previous.type === "long") {
    validateContextInput(LongWriteAgentsMdInputSchema, payload);
    await runCommand(
      context,
      "long.writeAgentsMd",
      payload,
      LongWriteAgentsMdResultSchema
    );
  } else {
    validateContextInput(WriteWritingContextInputSchema, payload);
    await runCommand(
      context,
      "catalog.writeWritingContext",
      payload,
      WriteWritingContextResultSchema
    );
  }
  context.broadcastChange({ domain: "work", resourceId: workId });
  return getWorkContext(context, { workId });
}

type BindingBook =
  | CatalogIndexBook
  | LongBookMetadata
  | (MysteryBookSummary & { bookType: "mystery" });

async function readBindingBook(
  context: MutationContext,
  workId: string,
  index: CatalogIndexSnapshot
): Promise<BindingBook> {
  if (isLongWorkId(workId)) {
    const { metadata } = await readCore(
      context.core,
      "long.getWorkspaceIndex",
      { bookId: workId },
      LongWorkspaceIndexResultSchema,
      NOT_FOUND
    );
    if (metadata) return metadata;
    const { books } = await readCore(
      context.core,
      "long.list",
      {},
      LongListBooksResultSchema
    );
    const book = books.find(({ id }) => id === workId);
    if (book) return book;
  } else if (isMysteryWorkId(workId)) {
    const { books } = await readCore(
      context.core,
      "mystery.list",
      {},
      MysteryListBooksResultSchema
    );
    const book = books.find(({ id }) => id === workId);
    if (book) return { ...book, bookType: "mystery" };
  } else {
    const book = index.books.find(({ id }) => id === workId);
    if (book) return book;
  }
  throw new ExternalControlError("external.not_found", NOT_FOUND);
}

function bindingProjection(
  book: BindingBook,
  teams: AgentTeamCatalogSnapshot
): ExternalWorkBindings {
  const flat = book.bookType === "academic" || book.bookType === "mystery";
  const libraries = flat
    ? {
        linkedMaterialLibraryIds: book.linkedMaterialIds,
        linkedSkillLibraryIds: book.linkedSkillIds
      }
    : {
        linkedMaterialLibraryIds: flattenMaterialIdsByKind(
          book.linkedMaterialIdsByKind
        ),
        linkedSkillLibraryIds: flattenSkillIdsByKind(book.linkedSkillIdsByKind),
        linkedMaterialIdsByKind: book.linkedMaterialIdsByKind,
        linkedSkillIdsByKind: book.linkedSkillIdsByKind
      };
  const active = activeAgentTeams(teams, book.bookType, book.id);
  const result = {
    workId: book.id,
    type: book.bookType,
    ...libraries,
    ...withOptionalResourceEntryBindings(
      book.linkedMaterialEntries,
      book.linkedSkillEntries
    ),
    ...(book.bookType === "long" && book.linkedResourceStageScopes
      ? { linkedResourceStageScopes: book.linkedResourceStageScopes }
      : {}),
    teamIds: teams.bookBindings?.[book.id] ?? [],
    effectiveTeamIds: active.teams.map(({ id }) => id),
    teamSource: active.source
  };
  return ExternalWorkBindingsSchema.parse({
    ...result,
    revision: createHash("sha256").update(JSON.stringify(result)).digest("hex")
  });
}

async function bindingState(context: MutationContext, workId: string) {
  const index = await readCatalogIndex(context.core);
  const [book, teams] = await Promise.all([
    readBindingBook(context, workId, index),
    context.agentTeams()
  ]);
  const bindings = bindingProjection(book, teams);
  return { index, book, teams, bindings };
}

export async function getWorkBindings(
  context: MutationContext,
  { workId }: ExternalGetWorkBindingsInput
): Promise<ExternalWorkBindings> {
  const { bindings, index } = await bindingState(context, workId);
  if (!context.virtualDirectory) return bindings;
  // Some manifests retain references to unregistered libraries so reopening
  // the folder can restore links. Hide them from the directory, keeping the
  // original revision for the next compare-and-set.
  const available = new Set(
    [...index.materials, ...index.skills].map((item) => item.id)
  );
  const live = (id: string) => available.has(id);
  bindings.linkedMaterialLibraryIds =
    bindings.linkedMaterialLibraryIds.filter(live);
  bindings.linkedSkillLibraryIds = bindings.linkedSkillLibraryIds.filter(live);
  for (const group of [
    bindings.linkedMaterialIdsByKind,
    bindings.linkedSkillIdsByKind
  ]) {
    if (group)
      for (const ids of Object.values(group)) {
        for (let i = ids.length - 1; i >= 0; i--)
          if (!live(ids[i]!)) ids.splice(i, 1);
      }
  }
  for (const field of [
    "linkedMaterialEntries",
    "linkedSkillEntries"
  ] as const) {
    const entries = bindings[field];
    if (!entries) continue;
    const filtered = Object.fromEntries(
      Object.entries(entries).filter(([id]) => live(id))
    );
    if (Object.keys(filtered).length > 0) bindings[field] = filtered;
    else delete bindings[field];
  }
  const scopes = bindings.linkedResourceStageScopes;
  if (scopes)
    for (const group of [scopes.materials, scopes.skills]) {
      for (const id of Object.keys(group)) if (!live(id)) delete group[id];
    }
  return bindings;
}

function assertLibraryIds(
  ids: readonly string[] | undefined,
  libraries: readonly { id: string; isUnbound?: boolean | undefined }[],
  domain: string
): void {
  if (!ids) return;
  const available = new Set(
    libraries.filter((item) => !item.isUnbound).map(({ id }) => id)
  );
  if (ids.some((id) => !available.has(id))) {
    throw new ExternalControlError(
      "external.invalid_input",
      `包含无效或不可绑定的${domain}库 ID。请用 list_libraries 确认。`
    );
  }
}

function assertEntryBindings(
  entryMap: LinkedResourceEntriesByLibraryInput | undefined,
  libraries: readonly {
    id: string;
    entries: ReadonlyArray<{ id: string }>;
  }[],
  domain: string,
  existing?: Readonly<Record<string, readonly string[]>>
): void {
  if (!entryMap) return;
  const byId = new Map(libraries.map((item) => [item.id, item]));
  for (const [libId, entryIds] of Object.entries(entryMap)) {
    if (!entryIds.length) continue;
    const existingSet = new Set(existing?.[libId] ?? []);
    const library = byId.get(libId);
    if (!library) {
      if (entryIds.every((id) => existingSet.has(id))) continue;
      throw new ExternalControlError(
        "external.invalid_input",
        `包含无效的${domain}库 ID：${libId}。请用 list_libraries 确认。`
      );
    }
    const available = new Set(library.entries.map(({ id }) => id));
    if (entryIds.some((id) => !available.has(id) && !existingSet.has(id))) {
      throw new ExternalControlError(
        "external.invalid_input",
        `包含无效的${domain}条目 ID。请用 get_library 确认。`
      );
    }
  }
}

export async function updateWorkBindings(
  context: MutationContext,
  input: ExternalUpdateWorkBindingsInput
): Promise<ExternalWorkBindings> {
  const {
    workId,
    baseRevision,
    linkedMaterialLibraryIds,
    linkedSkillLibraryIds,
    linkedMaterialEntries,
    linkedSkillEntries,
    teamIds
  } = input;
  assertNoActiveRun(context, [workId]);
  const { index, book, teams, bindings } = await bindingState(context, workId);
  if (bindings.revision !== baseRevision) staleRevision();

  if (teamIds !== undefined) {
    if (
      teamIds.some(
        (id) =>
          !teams.teams.some(
            (team) => team.id === id && team.workspaceType === book.bookType
          )
      )
    ) {
      throw new ExternalControlError(
        "external.invalid_input",
        "包含不存在或书型不匹配的团队 ID。请用 list_agent_teams 确认。"
      );
    }
    assertNoActiveRun(context, [workId]);
    await runCommand(
      context,
      "agentTeams.setBookBinding",
      {
        bookId: workId,
        workspaceType: book.bookType,
        teamIds,
        expectedTeamIds: bindings.teamIds
      },
      AgentTeamCatalogSnapshotSchema
    );
    context.broadcastChange({ domain: "agent_team", resourceId: workId });
    return getWorkBindings(context, { workId });
  }

  assertLibraryIds(linkedMaterialLibraryIds, index.materials, "素材");
  assertLibraryIds(linkedSkillLibraryIds, index.skills, "技能");
  assertEntryBindings(
    linkedMaterialEntries,
    index.materials,
    "素材",
    bindings.linkedMaterialEntries
  );
  assertEntryBindings(
    linkedSkillEntries,
    index.skills,
    "技能",
    bindings.linkedSkillEntries
  );
  assertNoActiveRun(context, [workId]);
  const linkedMaterialIds =
    linkedMaterialLibraryIds ?? bindings.linkedMaterialLibraryIds;
  const linkedSkillIds =
    linkedSkillLibraryIds ?? bindings.linkedSkillLibraryIds;
  const nextMaterialEntries =
    linkedMaterialEntries === undefined
      ? undefined
      : (canonicalizeResourceEntryBindings(
          linkedMaterialIds,
          linkedMaterialEntries
        ) ?? {});
  const nextSkillEntries =
    linkedSkillEntries === undefined
      ? undefined
      : (canonicalizeResourceEntryBindings(
          linkedSkillIds,
          linkedSkillEntries
        ) ?? {});
  if (book.bookType === "mystery") {
    await runCommand(
      context,
      "mystery.updateBindings",
      {
        bookId: workId,
        linkedMaterialIds,
        linkedSkillIds,
        ...(nextMaterialEntries === undefined
          ? {}
          : { linkedMaterialEntries: nextMaterialEntries }),
        ...(nextSkillEntries === undefined
          ? {}
          : { linkedSkillEntries: nextSkillEntries }),
        expectedRevision: book.revision
      },
      MysteryOpenBookResultSchema
    );
  } else if (book.bookType === "academic") {
    await runCommand(
      context,
      "catalog.updateBook",
      {
        bookId: workId,
        baseProjectRevision: book.projectRevision,
        ...(linkedMaterialLibraryIds === undefined
          ? {}
          : { linkedMaterialIds }),
        ...(linkedSkillLibraryIds === undefined ? {} : { linkedSkillIds }),
        ...(nextMaterialEntries === undefined
          ? {}
          : { linkedMaterialEntries: nextMaterialEntries }),
        ...(nextSkillEntries === undefined
          ? {}
          : { linkedSkillEntries: nextSkillEntries })
      },
      BookSchema
    );
  } else {
    const materialLinks =
      linkedMaterialLibraryIds === undefined
        ? book.linkedMaterialIdsByKind
        : materialIdsToByKind(
            linkedMaterialIds,
            index.materials,
            book.linkedMaterialIdsByKind
          );
    const skillLinks =
      linkedSkillLibraryIds === undefined
        ? book.linkedSkillIdsByKind
        : skillIdsToByKind(
            linkedSkillIds,
            index.skills,
            book.linkedSkillIdsByKind
          );
    if (book.bookType === "long") {
      const scopes = book.linkedResourceStageScopes;
      await runCommand(
        context,
        "long.updateBindings",
        {
          bookId: workId,
          linkedMaterialIdsByKind: materialLinks,
          linkedSkillIdsByKind: skillLinks,
          ...(nextMaterialEntries === undefined
            ? {}
            : { linkedMaterialEntries: nextMaterialEntries }),
          ...(nextSkillEntries === undefined
            ? {}
            : { linkedSkillEntries: nextSkillEntries }),
          expectedUpdatedAt: book.updatedAt,
          ...(scopes ? { linkedResourceStageScopes: scopes } : {})
        },
        LongOpenBookResultSchema
      );
    } else {
      await runCommand(
        context,
        "catalog.updateBook",
        {
          bookId: workId,
          baseProjectRevision: book.projectRevision,
          ...(linkedMaterialLibraryIds === undefined
            ? {}
            : { linkedMaterialIdsByKind: materialLinks }),
          ...(linkedSkillLibraryIds === undefined
            ? {}
            : { linkedSkillIdsByKind: skillLinks }),
          ...(nextMaterialEntries === undefined
            ? {}
            : { linkedMaterialEntries: nextMaterialEntries }),
          ...(nextSkillEntries === undefined
            ? {}
            : { linkedSkillEntries: nextSkillEntries })
        },
        BookSchema
      );
    }
  }
  context.broadcastChange({ domain: "work", resourceId: workId });
  return getWorkBindings(context, { workId });
}

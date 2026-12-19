import { z } from "zod";
import {
  CatalogIdSchema,
  CatalogTitleSchema,
  LibraryCustomTagSchema,
  MaterialKindSchema,
  SkillKindSchema
} from "@deepwrite/contracts";
import {
  ExternalManageEntryInputSchema,
  ExternalWriteEntryInputSchema
} from "@deepwrite/contracts/external-control";
import { getWorkBindings, updateWorkBindings } from "./book-settings-tools";
import { ExternalControlError } from "./errors";
import { getLibrary } from "./library-read-tools";
import {
  manageEntry,
  manageLibrary,
  writeEntry,
  updateScopedLibrary
} from "./library-write-tools";
import { assertNoActiveRun, type MutationContext } from "./mutation-client";

const create = z.discriminatedUnion("domain", [
  z.strictObject({
    domain: z.literal("material"),
    kind: MaterialKindSchema.default("other"),
    title: CatalogTitleSchema
  }),
  z.strictObject({
    domain: z.literal("skill"),
    kind: SkillKindSchema.default("general"),
    title: CatalogTitleSchema
  })
]);
const bind = z.strictObject({
  libraryId: CatalogIdSchema,
  domain: z.enum(["material", "skill"]).optional()
});
const entry = z.strictObject({
  libraryId: CatalogIdSchema,
  title: CatalogTitleSchema,
  content: ExternalManageEntryInputSchema.shape.content.unwrap(),
  stageId: ExternalManageEntryInputSchema.shape.stageId
});
const library = z.strictObject({ libraryId: CatalogIdSchema });
const update = library
  .extend({
    title: CatalogTitleSchema.optional(),
    overview: z.string().optional(),
    customTag: LibraryCustomTagSchema.nullable().optional(),
    kind: z.string().optional()
  })
  .refine((value) => Object.keys(value).length > 1);
const existingEntry = library.extend({ entryId: CatalogIdSchema });
const changeEntry = z.discriminatedUnion("action", [
  existingEntry.extend({
    action: z.literal("rename"),
    title: CatalogTitleSchema
  }),
  existingEntry.extend({ action: z.literal("duplicate") }),
  existingEntry.extend({
    action: z.literal("move"),
    targetLibraryId: CatalogIdSchema,
    stageId: entry.shape.stageId,
    beforeEntryId: CatalogIdSchema.optional()
  })
]);
export const directoryLibraryTools = new Set([
  "create_bound_library",
  "bind_library",
  "unbind_library",
  "update_bound_library",
  "duplicate_bound_library",
  "delete_bound_library",
  "delete_bound_entry",
  "create_bound_entry",
  "write_bound_entry",
  "manage_bound_entry"
]);

function invalid(message: string): never {
  throw new ExternalControlError("external.invalid_input", message);
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    invalid("请检查资料库操作参数。" + result.error.issues[0]?.message);
  return result.data;
}

// Invoked inside the external operation queue. The trusted directory dispatcher
// supplies workId. Never accept a replacement binding list from the caller.
export async function mutateDirectoryLibrary(
  context: MutationContext,
  tool: string,
  { workId: rawId, ...args }: Record<string, unknown>
) {
  const workId = parse(CatalogIdSchema, rawId);
  assertNoActiveRun(context, [workId]);
  const current = await getWorkBindings(context, { workId });
  const fieldFor = (domain: "material" | "skill") =>
    domain === "material"
      ? "linkedMaterialLibraryIds"
      : "linkedSkillLibraryIds";
  const scope = { bookId: workId, bookType: current.type };
  function boundDomain(id: string) {
    if (current.linkedMaterialLibraryIds.includes(id))
      return "material" as const;
    if (current.linkedSkillLibraryIds.includes(id)) return "skill" as const;
    invalid("只能操作本书已绑定的素材库或技能库。请先绑定该库。");
  }
  if (tool === "delete_bound_library") {
    const { libraryId } = parse(library, args);
    const domain = boundDomain(libraryId);
    const { title, trashId } = await manageLibrary(
      context,
      { action: "delete", libraryId },
      { managementScope: scope }
    );
    return { workId, domain, libraryId, title, trashId, deleted: true };
  }
  if (tool === "delete_bound_entry") {
    const { libraryId, entryId } = parse(existingEntry, args);
    const domain = boundDomain(libraryId);
    const { title, trashId } = await manageEntry(
      context,
      { action: "delete", libraryId, entryId },
      scope
    );
    return {
      workId,
      domain,
      libraryId,
      entryId,
      title,
      trashId,
      deleted: true
    };
  }
  if (tool === "update_bound_library") {
    const { libraryId, kind, ...metadata } = parse(update, args);
    const domain = boundDomain(libraryId);
    const category =
      kind === undefined
        ? {}
        : domain === "material"
          ? { materialKind: parse(MaterialKindSchema, kind) }
          : { skillKind: parse(SkillKindSchema, kind) };
    const saved = await updateScopedLibrary(context, {
      libraryId,
      domain,
      ...metadata,
      ...category,
      managementScope: scope
    });
    return { workId, domain, libraryId, title: saved.title };
  }
  if (tool === "write_bound_entry") {
    const input = parse(ExternalWriteEntryInputSchema, args);
    const domain = boundDomain(input.libraryId);
    const saved = await writeEntry(context, input, scope);
    return {
      workId,
      domain,
      libraryId: input.libraryId,
      entryId: input.entryId,
      title: saved.title,
      revision: saved.revision
    };
  }
  if (tool === "create_bound_entry" || tool === "manage_bound_entry") {
    const input =
      tool === "create_bound_entry"
        ? { action: "create" as const, ...parse(entry, args) }
        : parse(changeEntry, args);
    const domain = boundDomain(input.libraryId);
    const libraryId =
      input.action === "move" ? input.targetLibraryId : input.libraryId;
    if (boundDomain(libraryId) !== domain)
      invalid("只能在同类型的资料库之间移动条目。");
    const saved = await manageEntry(context, input, scope);
    return { workId, domain, libraryId, entryId: saved.id, title: saved.title };
  }
  let libraryId: string;
  let domain: "material" | "skill";
  let title: string;
  if (tool === "create_bound_library") {
    const input = parse(create, args);
    const result = await manageLibrary(
      context,
      { action: "create", ...input },
      {
        libraryType:
          current.type === "long" || current.type === "script"
            ? current.type
            : "short"
      }
    );
    if (!result.id)
      throw new ExternalControlError(
        "external.not_ready",
        "未取得新库 ID，请检查 DeepWrite 工作目录和库列表。"
      );
    libraryId = result.id;
    ({ domain, title } = input);
  } else if (tool === "duplicate_bound_library") {
    const source = parse(library, args);
    domain = boundDomain(source.libraryId);
    const copy = await manageLibrary(context, {
      action: "duplicate",
      ...source
    });
    if (!copy.id || !copy.title) invalid("未取得副本信息，请检查库列表。");
    libraryId = copy.id;
    title = copy.title;
  } else if (tool === "bind_library" || tool === "unbind_library") {
    const input = parse(bind, args);
    const library = await getLibrary(context.core, {
      libraryId: input.libraryId
    });
    if (input.domain && input.domain !== library.domain)
      invalid("资料库类型不匹配。");
    ({ id: libraryId, domain, title } = library);
  } else invalid("不支持该资料库操作。");

  const field = fieldFor(domain);
  const ids = current[field];
  const bound = tool !== "unbind_library";
  if (ids.includes(libraryId) !== bound) {
    try {
      const next = await updateWorkBindings(context, {
        workId,
        baseRevision: current.revision,
        [field]: bound
          ? [...ids, libraryId]
          : ids.filter((id) => id !== libraryId)
      });
      if (next[field].includes(libraryId) !== bound)
        invalid("未能确认本书绑定。");
    } catch (error) {
      if (tool !== "create_bound_library" && tool !== "duplicate_bound_library")
        throw error;
      throw new ExternalControlError(
        error instanceof ExternalControlError
          ? error.code
          : "external.not_ready",
        `库已创建（${libraryId}），请核对绑定并使用 library bind --library-id ${libraryId} 重试，不要重复创建。`
      );
    }
  }
  return { workId, domain, libraryId, title, bound };
}

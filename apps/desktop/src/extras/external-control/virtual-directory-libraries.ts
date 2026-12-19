import { z } from "zod";
import {
  CatalogIdSchema,
  CatalogTitleSchema,
  MaterialKindSchema,
  SkillKindSchema
} from "@deepwrite/contracts";
import { ExternalManageEntryInputSchema } from "@deepwrite/contracts/external-control";
import { getWorkBindings, updateWorkBindings } from "./book-settings-tools";
import { ExternalControlError } from "./errors";
import { getLibrary } from "./library-read-tools";
import { manageEntry, manageLibrary } from "./library-write-tools";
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
export const directoryLibraryTools = new Set([
  "create_bound_library",
  "bind_library",
  "create_bound_entry"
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
  if (tool === "create_bound_entry") {
    const input = parse(entry, args);
    const { libraryId } = input;
    const domain = current.linkedMaterialLibraryIds.includes(libraryId)
      ? "material"
      : current.linkedSkillLibraryIds.includes(libraryId)
        ? "skill"
        : undefined;
    if (!domain)
      invalid("只能向本书已绑定的素材库或技能库新增条目。请先绑定该库。");
    const added = await manageEntry(
      context,
      { action: "create", ...input },
      {
        bookId: workId,
        bookType: current.type
      }
    );
    return { workId, domain, libraryId, entryId: added.id, title: added.title };
  }
  let libraryId: string;
  let domain: "material" | "skill";
  let title: string;
  if (tool === "create_bound_library") {
    const input = parse(create, args);
    const result = await manageLibrary(
      context,
      { action: "create", ...input },
      current.type === "long" || current.type === "script"
        ? current.type
        : "short"
    );
    if (!result.id)
      throw new ExternalControlError(
        "external.not_ready",
        "未取得新库 ID，请检查 DeepWrite 工作目录和库列表。"
      );
    libraryId = result.id;
    ({ domain, title } = input);
  } else if (tool === "bind_library") {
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
  if (!ids.includes(libraryId)) {
    try {
      const next = await updateWorkBindings(context, {
        workId,
        baseRevision: current.revision,
        [field]: [...ids, libraryId]
      });
      if (!next[field].includes(libraryId)) invalid("未能确认本书绑定。");
    } catch (error) {
      if (tool !== "create_bound_library") throw error;
      throw new ExternalControlError(
        error instanceof ExternalControlError
          ? error.code
          : "external.not_ready",
        `库已创建（${libraryId}），请核对绑定并使用 library bind --library-id ${libraryId} 重试，不要重复创建。`
      );
    }
  }
  return { workId, domain, libraryId, title, bound: true };
}

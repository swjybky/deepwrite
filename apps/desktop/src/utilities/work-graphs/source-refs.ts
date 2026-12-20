import type {
  WorkGraphBookRef,
  WorkGraphDocument,
  WorkGraphSourceRef
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { directory, readBytes } from "./io";

export type EntityExists = (
  book: WorkGraphBookRef,
  ref: WorkGraphSourceRef
) => boolean | Promise<boolean>;
function entries(value: unknown) {
  return Array.isArray(value)
    ? value.filter(isRecord).filter((v) => v.enabled !== false)
    : [];
}

async function projectChecker(
  root: string,
  book: WorkGraphBookRef
): Promise<EntityExists | undefined> {
  const long = book.projectType === "long";
  const dir = await directory(root, long ? ["long"] : []);
  if (!dir) return;
  const manifest: unknown = JSON.parse(
    (await readBytes(dir, long ? "index.json" : "deepwrite.json")).toString(
      "utf8"
    )
  );
  if (!isRecord(manifest)) return;
  const characters = isRecord(manifest.characterStructure)
    ? entries(manifest.characterStructure.items)
    : [];
  const sections = isRecord(manifest.draft)
    ? entries(manifest.draft.sections)
    : [];
  const categories = entries(manifest.worldbuilding);
  const enabledGroups = new Set(
    entries(manifest.characterTypes).map((type) => type.id)
  );
  const sources = {
    catalog_character: characters,
    catalog_draft_section: sections,
    long_character: entries(manifest.characters).filter(
      (character) =>
        !character.group ||
        !Array.isArray(manifest.characterTypes) ||
        enabledGroups.has(character.group)
    ),
    long_worldbuilding_category: categories,
    long_worldbuilding_item: categories.flatMap((c) => entries(c.items))
  };
  const documents = new Set<string>();
  function visit(value: unknown) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (isRecord(value) && value.enabled !== false) {
      if (typeof value.id === "string") documents.add(value.id);
      if (typeof value.path === "string") documents.add(value.path);
      Object.values(value).forEach(visit);
    }
  }
  visit(manifest);
  const ids = Object.fromEntries(
    Object.entries(sources).map(([kind, items]) => [
      kind,
      new Set(items.map((item) => item.id))
    ])
  ) as Record<keyof typeof sources, Set<unknown>>;
  return (_, ref) =>
    ref.entityKind === "document"
      ? documents.has(ref.entityId)
      : ids[ref.entityKind].has(ref.entityId);
}

export async function markMissing(
  root: string,
  book: WorkGraphBookRef,
  doc: WorkGraphDocument,
  exists?: EntityExists
) {
  const items =
    doc.payload.renderer === "network"
      ? doc.payload.nodes
      : doc.payload.locations;
  for (const item of items) delete item.sourceMissing;
  if (!items.some((n) => n.sourceRef)) return doc;
  // A missing/unreadable index gives no evidence that a particular entity was deleted.
  const check =
    exists ?? (await projectChecker(root, book).catch(() => undefined));
  if (check)
    for (const item of items) {
      if (!item.sourceRef) continue;
      try {
        if (!(await check(book, item.sourceRef))) item.sourceMissing = true;
      } catch {
        continue;
      }
    }
  return doc;
}

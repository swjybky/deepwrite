import { join } from "node:path";
import {
  CurrentWeMediaBookProjectManifestSchema,
  MutateWeMediaStagesInputSchema,
  SaveDocumentResultSchema,
  WEMEDIA_STAGE_MAX_COUNT,
  createShortWorkspaceContentRevision,
  isBuiltinWeMediaStageId,
  parseBookImageLine,
  type CurrentWeMediaBookProjectManifest,
  type MutateWeMediaStagesInput,
  type SaveDocumentInput
} from "@deepwrite/contracts";
import { createId, reorderItemsByAnchor } from "@deepwrite/shared";
import {
  captureDocumentVersions,
  DocumentVersionStore
} from "../document-versions/version-store";
import {
  commitProjectTransaction,
  type ProjectTransactionFileOperation
} from "../project-transaction";
import {
  assertTextByteLength,
  commitProjectMarkdownUpdate,
  readProjectMarkdown,
  secureWritableProjectPath
} from "./paths-io";
import type { AcademicMutationDriver } from "./academic-mutations";
import type { FolderCatalogRegistry } from "./registry-types";
import { listBookImagePaths } from "../book-images/store";

interface Context {
  projectDirectory: string;
  manifest: CurrentWeMediaBookProjectManifest;
  registry: FolderCatalogRegistry;
  driver: Omit<AcademicMutationDriver, "readAcademicBook">;
}

async function validateNewImages(root: string, before: string, after: string) {
  const paths = (content: string) =>
    content.split(/\r?\n/u).map((line) => parseBookImageLine(line)?.path);
  const old = new Set(paths(before));
  const added = paths(after).filter(
    (path): path is string => !!path && !old.has(path)
  );
  if (!added.length) return;
  const existing = new Set(await listBookImagePaths(root));
  for (const path of added)
    if (!existing.has(path)) throw new Error("作品图片不存在：" + path);
}

export async function executeMutateWeMediaStages({
  projectDirectory,
  manifest,
  registry,
  driver,
  rawInput
}: Context & { rawInput: MutateWeMediaStagesInput }) {
  const raw = rawInput.mutation;
  if (raw.action === "delete" && isBuiltinWeMediaStageId(raw.stageId))
    throw new Error("内置阶段不可删除。");
  if (raw.action === "toggle" && raw.stageId === "body" && !raw.enabled)
    throw new Error("正文阶段必须保持启用。");
  const input = MutateWeMediaStagesInputSchema.parse(rawInput);
  if (!input.force)
    driver.assertBaseRevision(input.baseProjectRevision, manifest.revision);
  const now = driver.now();
  const { mutation } = input;
  let stages = manifest.stages.map((stage) => ({ ...stage }));
  const documents = manifest.documents.map((doc) => ({ ...doc }));
  const operations: ProjectTransactionFileOperation[] = [];
  if (mutation.action === "create") {
    if (stages.length >= WEMEDIA_STAGE_MAX_COUNT)
      throw new Error("自媒体文最多支持 16 个阶段。");
    const id = mutation.stageId ?? createId("stage");
    const { title, description, content = "" } = mutation;
    const path = "stages/" + id + ".md";
    stages.push({
      id,
      title,
      description,
      enabled: true,
      builtin: false,
      role: "custom"
    });
    documents.push({ id, title, path, createdAt: now, updatedAt: now });
    assertTextByteLength(content, driver.maxMarkdownBytes, "Markdown content");
    await validateNewImages(projectDirectory, "", content);
    operations.push({ action: "write", path, expectedSha256: null, content });
  } else {
    const index = stages.findIndex((s) => s.id === mutation.stageId);
    const stage = stages[index];
    if (!stage) throw new Error("阶段已删除或不存在。");
    const docIndex = documents.findIndex((doc) => doc.id === stage.id);
    const doc = documents[docIndex]!;
    switch (mutation.action) {
      case "update":
        stage.title = doc.title = mutation.title;
        stage.description = mutation.description;
        doc.updatedAt = now;
        break;
      case "toggle":
        stage.enabled = mutation.enabled;
        break;
      case "move": {
        const next = index + (mutation.direction === "up" ? -1 : 1);
        if (!stages[next]) throw new Error("阶段已位于列表边界。");
        stages.splice(index, 1);
        stages.splice(next, 0, stage);
        break;
      }
      case "reorder": {
        if (!stages.some((s) => s.id === mutation.anchorId))
          throw new Error("目标阶段不存在。");
        const result = reorderItemsByAnchor(
          stages,
          stage.id,
          mutation.anchorId,
          mutation.position
        );
        if (!result.moved) return;
        stages = result.items;
        break;
      }
      case "delete":
        if (stage.builtin) throw new Error("内置阶段不可删除。");
        stages.splice(index, 1);
        documents.splice(docIndex, 1);
        operations.push({ action: "delete", path: doc.path });
        break;
    }
  }
  const next = CurrentWeMediaBookProjectManifestSchema.parse({
    ...manifest,
    stages,
    documents,
    revision: manifest.revision + 1,
    updatedAt: now
  });
  const content = JSON.stringify(next, null, 2) + "\n";
  assertTextByteLength(content, driver.maxManifestBytes, "Manifest");
  operations.push({ action: "write", path: "deepwrite.json", content });
  await commitProjectTransaction({
    projectRoot: projectDirectory,
    operations,
    maxFileBytes: Math.max(driver.maxMarkdownBytes, driver.maxManifestBytes)
  });
  await driver.bumpRegistry(registry, now);
}

export async function saveWeMediaDocumentWithLock({
  projectDirectory,
  manifest,
  registry,
  driver,
  input
}: Context & { input: SaveDocumentInput }) {
  const doc = manifest.documents.find((d) => d.id === input.documentId);
  if (!doc || input.draftSectionChange) throw new Error("请指定自媒体文阶段。");
  if (!manifest.stages.some((stage) => stage.id === doc.id && stage.enabled))
    throw new Error("该阶段未启用。");
  if (input.title !== undefined && input.title !== doc.title)
    throw new Error("请通过阶段管理修改名称。");
  if (!input.force && input.baseRevision === undefined)
    driver.assertBaseRevision(input.baseProjectRevision, manifest.revision);
  const before = await readProjectMarkdown(
    projectDirectory,
    doc.path,
    driver.maxMarkdownBytes
  );
  if (!input.force && input.baseRevision !== undefined) {
    const revision = createShortWorkspaceContentRevision(before);
    if (revision !== input.baseRevision)
      throw driver.createConflictError(input.baseRevision, revision);
  }
  const content = input.preserveCurrentContent ? before : input.content;
  if (input.versionOrigin) {
    await validateNewImages(projectDirectory, before, content);
  }
  const now = driver.now();
  const next = CurrentWeMediaBookProjectManifestSchema.parse({
    ...manifest,
    revision: manifest.revision + 1,
    updatedAt: now,
    documents: manifest.documents.map((d) =>
      d === doc ? { ...d, updatedAt: now } : d
    )
  });
  await commitProjectMarkdownUpdate(
    await secureWritableProjectPath(projectDirectory, doc.path),
    content,
    before,
    join(projectDirectory, "deepwrite.json"),
    next,
    driver.maxMarkdownBytes,
    driver.maxManifestBytes
  );
  await driver.bumpRegistry(registry, now);
  if (input.versionOrigin && !input.preserveCurrentContent)
    await captureDocumentVersions(
      new DocumentVersionStore(
        projectDirectory,
        { workspace: "catalog", bookId: input.bookId, documentId: doc.id },
        driver.maxMarkdownBytes,
        driver.now
      ),
      before,
      content,
      input.versionOrigin
    );
  return SaveDocumentResultSchema.parse({
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: now,
    content,
    projectRevision: next.revision
  });
}

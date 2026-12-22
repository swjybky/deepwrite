import type { BookImageExportLoader } from "../../main/book-images/export-assets";
import {
  LongWorkspaceIndexSnapshotSchema,
  type VirtualDirectoryBookPreview,
  type VirtualDirectoryPreviewGroup
} from "@deepwrite/contracts";
import {
  ExternalWorkBindingsSchema,
  ExternalWorkDetailSchema,
  ExternalWorkContextSchema
} from "@deepwrite/contracts/external-control";
import { projectAssets } from "./asset-projector";
import { genrePath } from "./genre-paths";
import { classifyDeletion } from "./deletion-guard";
import { templates } from "./templates";
import {
  json,
  page,
  sha,
  type Book,
  type ProjectionFile,
  type Tool
} from "./projection";
import type { BookFolder } from "./path-guard";

export const longPlotStructurePath = "book/plot/structure.json";

export async function projectBook(
  book: Book,
  call: Tool,
  includeGlobal: boolean,
  presetsEnabled: boolean,
  root: string,
  loadImages?: BookImageExportLoader
) {
  const workId = book.bookId;
  const work = ExternalWorkDetailSchema.parse(
    await call("get_work", { workId })
  );
  const context = ExternalWorkContextSchema.parse(
    await call("get_work_context", { workId })
  );
  const bindings = ExternalWorkBindingsSchema.parse(
    await call("get_work_bindings", { workId })
  );
  const assets = await projectAssets(
    call,
    bindings,
    includeGlobal,
    presetsEnabled
  );
  const index =
    book.bookType === "long"
      ? LongWorkspaceIndexSnapshotSchema.parse(
          (
            (await call("get_long_structure", { workId })) as {
              workspaceIndex: unknown;
            }
          ).workspaceIndex
        )
      : undefined;
  const files: ProjectionFile[] = [
    ...templates(book, assets, sha(root).slice(0, 16)),
    ...assets,
    {
      path: "book/CONTEXT.md",
      text: context.content,
      revision: context.revision,
      updatedAt: work.updatedAt,
      ...(!context.truncated && { target: { kind: "context" as const } })
    }
  ];
  const counters = new Map<string, number>();
  const stageEnabled = new Map(
    work.stages?.map(({ id, enabled }) => [id, enabled])
  );
  for (const doc of work.documents) {
    if (doc.id === "agents_md") continue;
    const i = counters.get(doc.group) ?? 0;
    counters.set(doc.group, i + 1);
    // Reserve the ordinal so toggling a stage never renames its siblings.
    if (stageEnabled.get(doc.id) === false) continue;
    const path = "book/" + genrePath(book.bookType, doc, i, index);
    const text = await page(call, { workId, documentId: doc.id });
    const deletable =
      classifyDeletion(path) === "deletable" &&
      (book.bookType === "long" ||
        doc.group === "draft" ||
        doc.group === "reference_card" ||
        doc.group === "manuscript" ||
        doc.id.startsWith("stage_") ||
        doc.id.startsWith("clue_round:"));
    files.push({
      path,
      ...text,
      updatedAt: doc.updatedAt,
      ...(doc.group !== "continuity_ledger" && {
        target: { kind: "document" as const, documentId: doc.id },
        deletable
      })
    });
  }
  if (index) {
    // Volumes and arcs live in the index. Only story plots own Markdown files.
    const { volumes, arcs, storyPlots } = index.plot;
    files.push(
      {
        path: longPlotStructurePath,
        text: json({
          volumes,
          arcs,
          storyPlots: storyPlots.map(({ file, ...plot }) => ({
            ...plot,
            documentId: file.id
          }))
        })
      },
      {
        path: "book/ledger/continuity-summary.json",
        text: json(work.continuity ?? [])
      }
    );
  }
  if (loadImages && (book.bookType === "short" || book.bookType === "script")) {
    const { assets } = await loadImages(
      { projectType: book.bookType, projectId: workId },
      files.filter((f) => f.target?.kind === "document").map((f) => f.text)
    );
    for (const [path, asset] of assets)
      files.push({
        path: "book/" + path,
        text: asset.bytes.toString("base64")
      });
  }
  const catalog = files.map(({ path, target, assetKey, deletable }) => ({
    path,
    domain: target?.kind,
    assetKey,
    readOnly: !target,
    deletable: !!deletable,
    ...(target?.kind === "document" &&
      (path.startsWith("book/stages/") ||
        stageEnabled.has(target.documentId)) && { enabled: true }),
    ...(target?.kind === "document" && { documentId: target.documentId })
  }));
  files.push(
    {
      path: "book/_meta.json",
      text: json({
        ...book,
        documents: catalog.filter((c) => c.path.startsWith("book/"))
      })
    },
    { path: ".deepwrite/catalog.json", text: json(catalog) }
  );
  if (
    new Set(files.map((f) => f.path.normalize("NFC").toLowerCase())).size !==
    files.length
  )
    throw Error("Duplicate projection path.");
  return files;
}
export async function previewBookTree(
  book: Book,
  folder: BookFolder,
  files: ProjectionFile[]
): Promise<VirtualDirectoryBookPreview> {
  const groups: VirtualDirectoryPreviewGroup[] = [
    "root",
    ".agents/skills/",
    "book/",
    "active/",
    "library/",
    "tools/ & tasks/"
  ].map((title) => ({ title, files: [] }));
  for (const f of [
    ...files,
    {
      path: "tasks/status.json",
      text: json({ state: "offline" })
    } as ProjectionFile
  ]) {
    if (f.path.startsWith(".deepwrite/")) continue;
    const group =
      groups.find((g) => f.path.startsWith(g.title)) ??
      groups[/^(tools|tasks)\//u.test(f.path) ? 5 : 0]!;
    group.files.push({
      path: f.path,
      content: f.path.startsWith("book/images/")
        ? f.path
        : ((await folder.read(f.path)) ?? f.text),
      badge: f.path.startsWith("tasks/")
        ? "queue"
        : !f.target
          ? "readonly"
          : f.deletable
            ? "editable"
            : "protected"
    });
  }
  return {
    bookId: book.bookId,
    title: book.title,
    folderPath: folder.path,
    groups
  };
}

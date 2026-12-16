import { createWeMediaBookProjection } from "./weMediaBookProjection";
import { orderLibraryNodes } from "./libraryOrganizationProjection";
import { academicTreeT } from "../components/academic/academicTreeLabels";
import { plotStageLabel } from "../i18n/plotStageLabels";
import { createScopedTranslator } from "../i18n";
import { MATERIAL_STAGE_KINDS } from "@deepwrite/contracts/renderer";
import {
  MATERIAL_KINDS,
  SKILL_KINDS,
  type CatalogDocument,
  type CatalogDraftSection,
  type CatalogSnapshot,
  type Book,
  type CreativeBook,
  type MaterialKind,
  type MaterialLibrary,
  type MaterialLibraryKind,
  type MaterialStageId,
  type ShortWorkspaceStageId,
  type SkillKind,
  type SkillLibrary,
  type SkillStageId
} from "@deepwrite/contracts";
import type {
  ResourceTreeNode,
  ResourceTreeSection,
  WorkspaceDocument
} from "../types/workspace";

const t = createScopedTranslator("workspace");

export const MATERIAL_KIND_LABELS: Record<MaterialLibraryKind, string> = {
  get character() {
    return t("catalogWorkspace.characterMaterialLibrary");
  },
  get gimmick() {
    return t("catalogWorkspace.storyIdeaLibrary");
  },
  get plot() {
    return t("catalogWorkspace.plotMaterialLibrary");
  },
  get draft() {
    return t("catalogWorkspace.proseMaterialLibrary");
  },
  get other() {
    return t("catalogWorkspace.otherMaterialLibrary");
  },
  get mixed() {
    return t("catalogWorkspace.generalMaterialLibrary");
  }
};

export const MATERIAL_STAGE_LABELS: Record<MaterialStageId, string> = {
  get gimmick() {
    return t("catalogWorkspace.storyIdeas");
  },
  get character() {
    return t("catalogWorkspace.characterConcepts");
  },
  get pacing() {
    return t("catalogWorkspace.plotDesign");
  },
  get intro() {
    return t("catalogWorkspace.openingDesign");
  },
  get plot_refine() {
    return t("catalogWorkspace.plotRefinement");
  },
  get draft_excerpt() {
    return t("catalogWorkspace.proseExcerpts");
  },
  get other() {
    return t("catalogWorkspace.otherMaterials");
  }
};

export { MATERIAL_STAGE_KINDS } from "@deepwrite/contracts/renderer";

export const SKILL_KIND_LABELS: Record<SkillKind, string> = {
  get general() {
    return t("catalogWorkspace.generalSkillLibrary");
  },
  get plot() {
    return t("catalogWorkspace.plotDesignSkillLibrary");
  },
  get style() {
    return t("catalogWorkspace.writingStyleSkillLibrary");
  },
  get other() {
    return t("catalogWorkspace.otherSkillLibrary");
  }
};

export const SKILL_STAGE_LABELS: Record<SkillStageId, string> = {
  get character_design() {
    return t("catalogWorkspace.characterSkills");
  },
  get plot_design() {
    return t("catalogWorkspace.plotSkills");
  },
  get outline() {
    return t("catalogWorkspace.outlineSkills");
  },
  get draft() {
    return t("catalogWorkspace.proseWritingSkills");
  },
  get expert_section_writer() {
    return t("catalogWorkspace.sectionWritingSkills");
  }
};

const MATERIAL_TREE_KIND_LABELS: Record<MaterialKind, string> = {
  get character() {
    return t("catalogWorkspace.characterConcepts");
  },
  get plot() {
    return t("catalogWorkspace.plot");
  },
  get gimmick() {
    return t("catalogWorkspace.storyIdeas");
  },
  get draft() {
    return t("catalogWorkspace.manuscript");
  },
  get other() {
    return t("catalogWorkspace.other");
  }
};

const SKILL_KIND_TAG_LABELS: Record<SkillKind, string> = {
  get general() {
    return t("catalogWorkspace.general");
  },
  get plot() {
    return t("catalogWorkspace.plot");
  },
  get style() {
    return t("catalogWorkspace.writingStyle");
  },
  get other() {
    return t("catalogWorkspace.other");
  }
};

const LIBRARY_TYPE_LABELS = {
  get short() {
    return t("catalogWorkspace.shortStory");
  },
  get long() {
    return t("catalogWorkspace.novel");
  },
  get script() {
    return t("catalogWorkspace.screenplay");
  },
  get academic() {
    return academicTreeT("academicWork");
  }
} as const;

export interface CatalogWorkspaceProjection {
  resourceSections: ResourceTreeSection[];
  workspaceDocuments: WorkspaceDocument[];
  draftDirectories: DraftDirectoryProjection[];
  /**
   * Read-only lookup tables built alongside the projection. Keeping these on
   * the projection makes selection, navigation and draft recovery independent
   * of repeated full-tree walks as a catalog grows.
   */
  index: CatalogWorkspaceProjectionIndex;
}

export interface CatalogWorkspaceProjectionIndex {
  resourceNodeById: ReadonlyMap<string, ResourceTreeNode>;
  workspaceDocumentById: ReadonlyMap<string, WorkspaceDocument>;
  resourceIdByDocumentId: ReadonlyMap<string, string>;
  resourceTargetDocumentIdById: ReadonlyMap<string, string>;
  draftDirectoryById: ReadonlyMap<string, DraftDirectoryProjection>;
  draftDirectoryByWorkspaceId: ReadonlyMap<string, DraftDirectoryProjection>;
  preferredResourceIdByWorkspaceId: ReadonlyMap<string, string>;
  workspaceIdByResourceId: ReadonlyMap<string, string>;
}

export interface DraftSectionProjection {
  id: string;
  title: string;
  wordCountRequirement: string;
  chapterId?: string;
  briefDocumentId?: string;
  bodyDocumentId: string;
  stateDocumentId?: string;
  characterStateDocumentId: string;
}

export interface DraftDirectoryProjection {
  id: string;
  workspaceId: string;
  workspaceType: "short" | "script" | "academic";
  title: string;
  sections: DraftSectionProjection[];
}

export function resolvePreferredBookResourceId(
  projection: CatalogWorkspaceProjection | undefined,
  workspaceId: string
): string | undefined {
  return projection?.index.preferredResourceIdByWorkspaceId.get(workspaceId);
}

export function findProjectedResourceNode(
  projection: CatalogWorkspaceProjection | undefined,
  resourceId: string
): ResourceTreeNode | undefined {
  return projection?.index.resourceNodeById.get(resourceId);
}

export function resolveProjectedResourceIdForDocumentId(
  projection: CatalogWorkspaceProjection | undefined,
  documentId: string
): string | undefined {
  return projection?.index.resourceIdByDocumentId.get(documentId);
}

export function resolveProjectedResourceTargetDocumentId(
  projection: CatalogWorkspaceProjection | undefined,
  resourceId: string
): string {
  return (
    projection?.index.resourceTargetDocumentIdById.get(resourceId) ?? resourceId
  );
}

export function resolveBookWorkspaceId(
  projection: CatalogWorkspaceProjection | undefined,
  resourceId: string
): string | undefined {
  return projection?.index.workspaceIdByResourceId.get(resourceId);
}

export function findProjectedWorkspaceDocument(
  projection: CatalogWorkspaceProjection | undefined,
  documentId: string
): WorkspaceDocument | undefined {
  return projection?.index.workspaceDocumentById.get(documentId);
}

export function findProjectedDraftDirectoryForWorkspace(
  projection: CatalogWorkspaceProjection | undefined,
  workspaceId: string
): DraftDirectoryProjection | undefined {
  return projection?.index.draftDirectoryByWorkspaceId.get(workspaceId);
}

export function resolveDraftSectionResourceId(
  directoryNode: ResourceTreeNode | undefined,
  sectionId: string
): string | undefined {
  const visit = (
    nodes: readonly ResourceTreeNode[] | undefined
  ): string | undefined => {
    for (const child of nodes ?? []) {
      if (child.expertSectionId === sectionId) return child.id;
      const nested = visit(child.children);
      if (nested) return nested;
    }
    return undefined;
  };
  return visit(directoryNode?.children);
}

export function resolveDraftSectionProjection(
  directory: DraftDirectoryProjection,
  selectedSectionId?: string,
  nodeSectionId?: string
): DraftSectionProjection | undefined {
  return (
    (selectedSectionId
      ? directory.sections.find((section) => section.id === selectedSectionId)
      : undefined) ??
    (nodeSectionId
      ? directory.sections.find((section) => section.id === nodeSectionId)
      : undefined) ??
    directory.sections[0]
  );
}

function setIndexValueIfAbsent<Key, Value>(
  index: Map<Key, Value>,
  key: Key,
  value: Value
): void {
  if (!index.has(key)) index.set(key, value);
}

function createCatalogWorkspaceProjectionIndex(
  resourceSections: readonly ResourceTreeSection[],
  workspaceDocuments: readonly WorkspaceDocument[],
  draftDirectories: readonly DraftDirectoryProjection[]
): CatalogWorkspaceProjectionIndex {
  const resourceNodeById = new Map<string, ResourceTreeNode>();
  const workspaceDocumentById = new Map<string, WorkspaceDocument>();
  const resourceIdByDocumentId = new Map<string, string>();
  const resourceTargetDocumentIdById = new Map<string, string>();
  const draftDirectoryById = new Map<string, DraftDirectoryProjection>();
  const draftDirectoryByWorkspaceId = new Map<
    string,
    DraftDirectoryProjection
  >();
  const preferredResourceIdByWorkspaceId = new Map<string, string>();
  const workspaceIdByResourceId = new Map<string, string>();

  for (const directory of draftDirectories) {
    setIndexValueIfAbsent(draftDirectoryById, directory.id, directory);
    setIndexValueIfAbsent(
      draftDirectoryByWorkspaceId,
      directory.workspaceId,
      directory
    );
    setIndexValueIfAbsent(
      preferredResourceIdByWorkspaceId,
      directory.workspaceId,
      directory.id
    );
    setIndexValueIfAbsent(
      workspaceIdByResourceId,
      directory.id,
      directory.workspaceId
    );
  }

  for (const document of workspaceDocuments) {
    setIndexValueIfAbsent(workspaceDocumentById, document.id, document);
    if (!document.workspaceId) continue;
    setIndexValueIfAbsent(
      preferredResourceIdByWorkspaceId,
      document.workspaceId,
      document.id
    );
    if (document.domain === "creation") {
      setIndexValueIfAbsent(
        workspaceIdByResourceId,
        document.id,
        document.workspaceId
      );
    }
  }

  const visit = (
    nodes: readonly ResourceTreeNode[],
    creationSection: boolean
  ): void => {
    for (const node of nodes) {
      setIndexValueIfAbsent(resourceNodeById, node.id, node);
      setIndexValueIfAbsent(resourceIdByDocumentId, node.id, node.id);
      if (node.targetDocumentId) {
        setIndexValueIfAbsent(
          resourceIdByDocumentId,
          node.targetDocumentId,
          node.id
        );
      }
      if (node.briefDocumentId) {
        setIndexValueIfAbsent(
          resourceIdByDocumentId,
          node.briefDocumentId,
          node.id
        );
      }
      if (node.stateDocumentId) {
        setIndexValueIfAbsent(
          resourceIdByDocumentId,
          node.stateDocumentId,
          node.id
        );
      }
      if (node.characterStateDocumentId) {
        setIndexValueIfAbsent(
          resourceIdByDocumentId,
          node.characterStateDocumentId,
          node.id
        );
      }
      const firstNestedTarget = (
        children: readonly ResourceTreeNode[] | undefined
      ): string | undefined => {
        for (const child of children ?? []) {
          if (child.targetDocumentId) return child.targetDocumentId;
          const nested = firstNestedTarget(child.children);
          if (nested) return nested;
        }
        return undefined;
      };
      const targetDocumentId =
        node.targetDocumentId ??
        (node.stageCategoryId === "draft" || node.academicChapterItem
          ? firstNestedTarget(node.children)
          : undefined) ??
        node.id;
      setIndexValueIfAbsent(
        resourceTargetDocumentIdById,
        node.id,
        targetDocumentId
      );

      if (creationSection) {
        if (
          node.catalogNodeType === "book" &&
          (node.workspaceType === "wemedia" ||
            draftDirectoryByWorkspaceId.has(node.id))
        ) {
          setIndexValueIfAbsent(workspaceIdByResourceId, node.id, node.id);
        }
        if (node.targetDocumentId) {
          const target = workspaceDocumentById.get(node.targetDocumentId);
          if (target?.domain === "creation" && target.workspaceId) {
            setIndexValueIfAbsent(
              workspaceIdByResourceId,
              node.id,
              target.workspaceId
            );
          }
        }
      }
      visit(node.children ?? [], creationSection);
    }
  };

  for (const section of resourceSections) {
    visit(section.nodes, section.id === "creation");
  }

  return {
    resourceNodeById,
    workspaceDocumentById,
    resourceIdByDocumentId,
    resourceTargetDocumentIdById,
    draftDirectoryById,
    draftDirectoryByWorkspaceId,
    preferredResourceIdByWorkspaceId,
    workspaceIdByResourceId
  };
}

function catalogNodeId(...parts: string[]): string {
  return ["catalog", ...parts.map((part) => encodeURIComponent(part))].join(
    ":"
  );
}

function indexedContentBytes(
  value: object,
  field: "contentBytes" | "overviewContentBytes" = "contentBytes"
): number | undefined {
  const candidate = (value as Record<string, unknown>)[field];
  return typeof candidate === "number" && Number.isSafeInteger(candidate)
    ? candidate
    : undefined;
}

function indexedContentStamp(
  value: object,
  field: "contentStamp" | "overviewContentStamp" = "contentStamp"
): string | undefined {
  const candidate = (value as Record<string, unknown>)[field];
  return typeof candidate === "string" && candidate.length > 0
    ? candidate
    : undefined;
}

function catalogContentState(
  value: object,
  field: "contentBytes" | "overviewContentBytes" = "contentBytes"
): Pick<
  WorkspaceDocument,
  "catalogContentBytes" | "catalogContentStamp" | "catalogContentLoaded"
> {
  const contentBytes = indexedContentBytes(value, field);
  const contentStamp = indexedContentStamp(
    value,
    field === "overviewContentBytes" ? "overviewContentStamp" : "contentStamp"
  );
  return contentBytes === undefined
    ? { catalogContentLoaded: true }
    : {
        catalogContentBytes: contentBytes,
        ...(contentStamp ? { catalogContentStamp: contentStamp } : {}),
        catalogContentLoaded: false
      };
}

function materialEntryDocumentId(libraryId: string, entryId: string): string {
  return catalogNodeId("material-entry", libraryId, entryId);
}

function materialOverviewDocumentId(libraryId: string): string {
  return catalogNodeId("material-overview", libraryId);
}

function skillEntryDocumentId(libraryId: string, entryId: string): string {
  return catalogNodeId("skill-entry", libraryId, entryId);
}

function skillOverviewDocumentId(libraryId: string): string {
  return catalogNodeId("skill-overview", libraryId);
}

export function bookDocumentId(bookId: string, documentId: string): string {
  return catalogNodeId("book-document", bookId, documentId);
}

function uniqueIds(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function linkedMaterialLibraryIds(book: CreativeBook): string[] {
  return uniqueIds(
    MATERIAL_KINDS.flatMap((kind) => book.linkedMaterialIdsByKind[kind])
  );
}

function linkedSkillLibraryIds(book: CreativeBook): string[] {
  return uniqueIds(
    SKILL_KINDS.flatMap((kind) => book.linkedSkillIdsByKind[kind])
  );
}

function inferWorkspaceStageId(
  document: CatalogDocument,
  enabledPlotStageIds: ReadonlySet<string>
): ShortWorkspaceStageId | undefined {
  if (
    document.id === "character_design" ||
    document.title.trim() === "人物" ||
    document.title.trim() === "人物设计"
  ) {
    return "character_design";
  }
  if (enabledPlotStageIds.has(document.id)) {
    return document.id;
  }
  return undefined;
}

function createBookDocument(
  book: CreativeBook,
  document: CatalogDocument,
  stageId: ShortWorkspaceStageId | undefined,
  plotStage: CreativeBook["plotStages"][number] | undefined,
  plotStageIndex: number,
  characterItem?: { id: string; title: string; order: number }
): WorkspaceDocument {
  const stageLabel = () =>
    stageId === "character_design"
      ? (characterItem?.title ??
        (book.characterStructure.format === "list"
          ? t("catalogWorkspace.overview")
          : t("catalogWorkspace.characters")))
      : plotStage
        ? plotStageLabel(plotStage)
        : document.title;
  const documentPath = () =>
    plotStage
      ? [book.title, t("catalogWorkspace.plot"), plotStageLabel(plotStage)]
      : stageId === "character_design"
        ? characterItem
          ? [book.title, t("catalogWorkspace.characters"), characterItem.title]
          : book.characterStructure.format === "list"
            ? [
                book.title,
                t("catalogWorkspace.characters"),
                t("catalogWorkspace.overview")
              ]
            : [book.title, t("catalogWorkspace.characters")]
        : [book.title, t("catalogWorkspace.plot"), document.title];
  const documentTitle = () =>
    stageId === "character_design" &&
    !characterItem &&
    book.characterStructure.format === "list"
      ? t("catalogWorkspace.overview")
      : plotStage && document.title === plotStage.title
        ? plotStageLabel(plotStage)
        : document.title;
  return {
    id: bookDocumentId(book.id, document.id),
    domain: "creation",
    get title() {
      return documentTitle();
    },
    get eyebrow() {
      return stageId
        ? `${LIBRARY_TYPE_LABELS[book.bookType]} · ${stageLabel()}`
        : t("catalogWorkspace.otherDocuments", {
            value: LIBRARY_TYPE_LABELS[book.bookType]
          });
    },
    get path() {
      return documentPath();
    },
    content: document.content,
    ...catalogContentState(document),
    format: stageId === "draft" ? "正文" : "设定",
    workspaceId: book.id,
    workspaceType: book.bookType,
    workspaceTitle: book.title,
    workspaceCategories: [book.genre],
    ...(stageId ? { stageId } : {}),
    ...(stageId === "character_design"
      ? {
          shortAgentId:
            book.bookType === "short"
              ? ("short" as const)
              : ("script" as const),
          characterFileKind: characterItem
            ? ("item" as const)
            : ("overview" as const),
          ...(characterItem
            ? {
                characterItemId: characterItem.id,
                characterItemOrder: characterItem.order
              }
            : {})
        }
      : plotStage
        ? {
            shortAgentId:
              book.bookType === "short"
                ? ("short" as const)
                : ("script" as const),
            plotStageDescription: plotStage.description,
            plotStageOrder: plotStageIndex
          }
        : {}),
    catalogDocumentId: document.id,
    ...(book.projectRevision === undefined
      ? {}
      : { catalogProjectRevision: book.projectRevision })
  };
}

function createDraftFileDocument(
  book: CreativeBook,
  section: CatalogDraftSection,
  sectionOrder: number,
  fileKind: "body" | "character-state"
): WorkspaceDocument {
  const source = fileKind === "body" ? section.body : section.characterState;
  const fileLabel = () =>
    fileKind === "body"
      ? t("catalogWorkspace.manuscript")
      : t("catalogWorkspace.characterState");
  return {
    id: bookDocumentId(book.id, source.id),
    domain: "creation",
    get title() {
      return fileKind === "body"
        ? section.title
        : t("catalogWorkspace.characterState2", { value: section.title });
    },
    get eyebrow() {
      return fileKind === "body"
        ? t("catalogWorkspace.message", {
            value: LIBRARY_TYPE_LABELS[book.bookType],
            value2:
              book.bookType === "script"
                ? t("catalogWorkspace.episodeScript")
                : t("catalogWorkspace.sectionManuscript")
          })
        : t("catalogWorkspace.characterState2", {
            value: LIBRARY_TYPE_LABELS[book.bookType]
          });
    },
    get path() {
      return [book.title, book.draft.title, section.title, fileLabel()];
    },
    content: source.content,
    ...catalogContentState(source),
    format: fileKind === "body" ? "正文" : "账本",
    workspaceId: book.id,
    workspaceType: book.bookType,
    workspaceTitle: book.title,
    workspaceCategories: [book.genre],
    stageId: "draft",
    shortAgentId: book.bookType === "short" ? "short" : "script",
    expertSectionId: section.id,
    expertSectionOrder: sectionOrder,
    expertWordCountRequirement: section.wordCountRequirement,
    draftDirectoryId: book.draft.id,
    draftFileKind: fileKind,
    catalogDocumentId: source.id,
    ...(book.projectRevision === undefined
      ? {}
      : { catalogProjectRevision: book.projectRevision })
  };
}

type AcademicBookProjector = (
  book: Extract<Book, { bookType: "academic" }>
) => {
  node: ResourceTreeNode;
  documents: WorkspaceDocument[];
  draftDirectory: DraftDirectoryProjection;
};

let registeredAcademicBookProjector: AcademicBookProjector | null = null;
let academicBookProjectorLoad: Promise<AcademicBookProjector> | null = null;

export function registerAcademicBookProjector(
  projector: AcademicBookProjector
): void {
  registeredAcademicBookProjector = projector;
}

export async function ensureAcademicBookProjectorLoaded(): Promise<void> {
  if (registeredAcademicBookProjector) return;
  academicBookProjectorLoad ??= import("./academicBookProjection").then(
    (mod) => {
      registeredAcademicBookProjector = mod.createAcademicBookProjection;
      return mod.createAcademicBookProjection;
    }
  );
  await academicBookProjectorLoad;
}

function createBookProjection(book: Book): {
  node: ResourceTreeNode;
  documents: WorkspaceDocument[];
  draftDirectory?: DraftDirectoryProjection;
} {
  if (book.bookType === "wemedia")
    return createWeMediaBookProjection(
      book,
      bookDocumentId,
      catalogContentState
    );
  if (book.bookType === "academic") {
    if (!registeredAcademicBookProjector) {
      throw new Error("Academic book projection module has not been loaded.");
    }
    return registeredAcademicBookProjector(book);
  }
  const enabledPlotStages = book.plotStages.filter((stage) => stage.enabled);
  const enabledPlotStageById = new Map(
    enabledPlotStages.map((stage) => [stage.id, stage] as const)
  );
  const enabledPlotStageOrderById = new Map(
    enabledPlotStages.map((stage, index) => [stage.id, index] as const)
  );
  const enabledPlotStageIds = new Set(enabledPlotStageById.keys());
  const plotStageIds = new Set(book.plotStages.map((stage) => stage.id));
  const characterItems = new Map(
    book.characterStructure.format === "list"
      ? book.characterStructure.items.map((item) => [item.id, item] as const)
      : []
  );
  const projected = book.documents
    .filter((document) => {
      return (
        !plotStageIds.has(document.id) || enabledPlotStageIds.has(document.id)
      );
    })
    .map((document) => {
      const characterItem = characterItems.get(document.id);
      const stageId = characterItem
        ? ("character_design" as const)
        : inferWorkspaceStageId(document, enabledPlotStageIds);
      const plotStage = stageId ? enabledPlotStageById.get(stageId) : undefined;
      return {
        source: document,
        stageId,
        characterItem,
        document: createBookDocument(
          book,
          document,
          stageId,
          plotStage,
          plotStage ? (enabledPlotStageOrderById.get(plotStage.id) ?? -1) : -1,
          characterItem
        )
      };
    });
  const stageNodes = new Map<ShortWorkspaceStageId, ResourceTreeNode>();
  const otherNodes: ResourceTreeNode[] = [];
  for (const item of projected) {
    const node: ResourceTreeNode = {
      id: item.document.id,
      get label() {
        return item.stageId === "character_design"
          ? t("catalogWorkspace.characters")
          : item.document.title;
      },
      icon: "file",
      catalogNodeType: "document",
      stageCategoryId: item.stageId ?? "other",
      ...(item.stageId && enabledPlotStageById.has(item.stageId)
        ? { plotStageId: item.stageId }
        : {}),
      workspaceType: book.bookType,
      ...(item.stageId ? {} : { muted: false })
    };
    if (item.stageId === "character_design" && item.characterItem) {
      // List-style character items are projected under the synthetic character directory.
    } else if (item.stageId) {
      stageNodes.set(item.stageId, node);
    } else {
      otherNodes.push(node);
    }
  }

  const draftDirectoryId = catalogNodeId(
    "book-draft-directory",
    book.id,
    book.draft.id
  );
  const draftDocuments = book.draft.sections.flatMap(
    (section, sectionOrder) => [
      createDraftFileDocument(book, section, sectionOrder, "body"),
      createDraftFileDocument(book, section, sectionOrder, "character-state")
    ]
  );
  const draftDirectory: DraftDirectoryProjection = {
    id: draftDirectoryId,
    workspaceId: book.id,
    workspaceType: book.bookType,
    get title() {
      return book.draft.title;
    },
    sections: book.draft.sections.map((section) => ({
      id: section.id,
      get title() {
        return section.title;
      },
      wordCountRequirement: section.wordCountRequirement,
      bodyDocumentId: bookDocumentId(book.id, section.body.id),
      characterStateDocumentId: bookDocumentId(
        book.id,
        section.characterState.id
      )
    }))
  };
  stageNodes.set("draft", {
    id: draftDirectoryId,
    get label() {
      return book.draft.title === "正文"
        ? t("catalogWorkspace.manuscript")
        : book.draft.title;
    },
    icon: "folder",
    catalogNodeType: "category",
    stageCategoryId: "draft",
    selectableBranch: true,
    shortAgentId: book.bookType === "short" ? "short" : "script",
    draftDirectoryId: book.draft.id,
    workspaceType: book.bookType,
    children: draftDirectory.sections.map((section) => ({
      id: catalogNodeId(
        "book-expert-section",
        book.id,
        book.draft.id,
        section.id
      ),
      get label() {
        return section.title;
      },
      icon: "file",
      catalogNodeType: "document",
      stageCategoryId: "draft",
      targetDocumentId: section.bodyDocumentId,
      characterStateDocumentId: section.characterStateDocumentId,
      shortAgentId: book.bookType === "short" ? "short" : "script",
      expertSectionId: section.id,
      draftDirectoryId: book.draft.id,
      workspaceType: book.bookType
    }))
  });

  const children: ResourceTreeNode[] = [];
  const character = stageNodes.get("character_design");
  if (character) {
    if (book.characterStructure.format === "list") {
      const characterItemNodes = projected
        .filter((item) => item.characterItem !== undefined)
        .sort(
          (left, right) =>
            left.characterItem!.order - right.characterItem!.order
        )
        .map((item) => ({
          id: item.document.id,
          get label() {
            return item.characterItem!.title;
          },
          icon: "file" as const,
          catalogNodeType: "document" as const,
          stageCategoryId: "character_design",
          workspaceType: book.bookType,
          shortAgentId:
            book.bookType === "short"
              ? ("short" as const)
              : ("script" as const),
          characterItemId: item.characterItem!.id
        }));
      children.push({
        id: catalogNodeId("book-category", book.id, "character"),
        get label() {
          return t("catalogWorkspace.characters");
        },
        icon: "user",
        catalogNodeType: "category",
        stageCategoryId: "character_design",
        workspaceType: book.bookType,
        selectableBranch: true,
        targetDocumentId: character.id,
        shortAgentId: book.bookType === "short" ? "short" : "script",
        characterDirectory: true,
        // The directory itself opens the overview; only items are listed.
        children: characterItemNodes
      });
    } else {
      children.push(character);
    }
  }
  const plotChildren = enabledPlotStages
    .map(({ id }) => stageNodes.get(id))
    .filter((node): node is ResourceTreeNode => node !== undefined);
  children.push({
    id: catalogNodeId("book-category", book.id, "plot"),
    get label() {
      return t("catalogWorkspace.plot");
    },
    icon: "sparkles",
    catalogNodeType: "category",
    stageCategoryId: "plot",
    workspaceType: book.bookType,
    children: [...plotChildren, ...otherNodes]
  });
  const draft = stageNodes.get("draft");
  if (draft) children.push(draft);

  return {
    node: {
      id: book.id,
      get label() {
        return book.title;
      },
      icon: "book",
      get badge() {
        return LIBRARY_TYPE_LABELS[book.bookType];
      },
      workspaceType: book.bookType,
      catalogNodeType: "book",
      ...(book.projectRevision === undefined
        ? {}
        : { projectRevision: book.projectRevision }),
      boundMaterialLibraryIds: linkedMaterialLibraryIds(book),
      boundSkillLibraryIds: linkedSkillLibraryIds(book),
      boundMaterialLibraryIdsByKind: {
        ...book.linkedMaterialIdsByKind,
        character: [...book.linkedMaterialIdsByKind.character],
        gimmick: [...book.linkedMaterialIdsByKind.gimmick],
        plot: [...book.linkedMaterialIdsByKind.plot],
        draft: [...book.linkedMaterialIdsByKind.draft],
        other: [...book.linkedMaterialIdsByKind.other]
      },
      boundSkillLibraryIdsByKind: {
        ...book.linkedSkillIdsByKind,
        general: [...book.linkedSkillIdsByKind.general],
        plot: [...book.linkedSkillIdsByKind.plot],
        style: [...book.linkedSkillIdsByKind.style],
        other: [...book.linkedSkillIdsByKind.other]
      },
      children
    },
    documents: [...projected.map((item) => item.document), ...draftDocuments],
    draftDirectory
  };
}

function materialGenreParts(library: MaterialLibrary): string[] {
  return [library.parentGenre.trim(), library.subGenre.trim()].filter(Boolean);
}

function createMaterialLibraryNode(library: MaterialLibrary): ResourceTreeNode {
  return {
    id: library.id,
    get label() {
      return library.title;
    },
    icon: "archive",
    catalogNodeType: "library",
    libraryId: library.id,
    ...(library.isBuiltin ? { readOnly: true } : {}),
    ...(library.projectRevision === undefined
      ? {}
      : { projectRevision: library.projectRevision }),
    materialKind: library.materialKind,
    ...(library.customTag ? { customTag: library.customTag } : {}),
    workspaceType: library.materialType,
    ...(library.parentGenre.trim()
      ? { parentGenre: library.parentGenre.trim() }
      : {}),
    ...(library.subGenre.trim() ? { subGenre: library.subGenre.trim() } : {}),
    // Selecting the library opens its introduction; only entries are listed.
    selectableBranch: true,
    targetDocumentId: materialOverviewDocumentId(library.id),
    children: [
      ...library.entries.map((entry) => ({
        id: materialEntryDocumentId(library.id, entry.id),
        get label() {
          return entry.title;
        },
        icon: "file" as const,
        catalogNodeType: "document" as const,
        libraryId: library.id,
        workspaceType: library.materialType,
        catalogEntryId: entry.id,
        ...(library.isBuiltin ? { readOnly: true } : {}),
        materialKind: MATERIAL_STAGE_KINDS[entry.stageId],
        stageCategoryId: entry.stageId,
        ...(library.parentGenre.trim()
          ? { parentGenre: library.parentGenre.trim() }
          : {}),
        ...(library.subGenre.trim()
          ? { subGenre: library.subGenre.trim() }
          : {})
      }))
    ]
  };
}

function createMaterialDocuments(
  library: MaterialLibrary
): WorkspaceDocument[] {
  const typeLabel = () => t("catalogWorkspace.material");
  const genreParts = materialGenreParts(library);
  const readOnly = library.isBuiltin ? { readOnly: true as const } : {};
  const overviewKind =
    library.materialKind === "mixed" ? undefined : library.materialKind;
  const overview: WorkspaceDocument = {
    id: materialOverviewDocumentId(library.id),
    domain: "material",
    get title() {
      return t("catalogWorkspace.libraryIntroduction2", {
        title: library.title
      });
    },
    get eyebrow() {
      return [
        typeLabel(),
        ...genreParts,
        library.customTag ?? MATERIAL_KIND_LABELS[library.materialKind]
      ].join(" · ");
    },
    get path() {
      return [library.title, t("catalogWorkspace.libraryIntroduction")];
    },
    content: library.overview,
    ...catalogContentState(library, "overviewContentBytes"),
    format: "素材",
    catalogLibraryField: "overview",
    libraryId: library.id,
    ...(library.projectRevision === undefined
      ? {}
      : { catalogProjectRevision: library.projectRevision }),
    ...(overviewKind ? { materialKind: overviewKind } : {}),
    ...(library.parentGenre.trim()
      ? { parentGenre: library.parentGenre.trim() }
      : {}),
    ...(library.subGenre.trim() ? { subGenre: library.subGenre.trim() } : {}),
    ...readOnly
  };
  return [
    overview,
    ...library.entries.map((entry) => {
      const kind = MATERIAL_STAGE_KINDS[entry.stageId];
      return {
        id: materialEntryDocumentId(library.id, entry.id),
        domain: "material" as const,
        get title() {
          return entry.title;
        },
        get eyebrow() {
          return [
            typeLabel(),
            ...genreParts,
            library.customTag ?? MATERIAL_KIND_LABELS[kind]
          ].join(" · ");
        },
        get path() {
          return [
            library.title,
            library.customTag ?? MATERIAL_KIND_LABELS[kind],
            ...genreParts,
            MATERIAL_STAGE_LABELS[entry.stageId],
            entry.title
          ];
        },
        content: entry.body,
        ...catalogContentState(entry),
        format: "素材" as const,
        catalogEntryId: entry.id,
        libraryId: library.id,
        ...(library.projectRevision === undefined
          ? {}
          : { catalogProjectRevision: library.projectRevision }),
        materialKind: kind,
        stageCategoryId: entry.stageId,
        ...(library.parentGenre.trim()
          ? { parentGenre: library.parentGenre.trim() }
          : {}),
        ...(library.subGenre.trim()
          ? { subGenre: library.subGenre.trim() }
          : {}),
        ...readOnly
      };
    })
  ];
}

function missingLibraryNode(
  domain: "material" | "skill",
  libraryId: string
): ResourceTreeNode {
  return {
    id: catalogNodeId(domain, "missing-library", libraryId),
    get label() {
      return t("catalogWorkspace.missingLibrary", {
        value:
          domain === "material"
            ? t("catalogWorkspace.material")
            : t("catalogWorkspace.skill"),
        libraryId: libraryId
      });
    },
    icon: domain === "material" ? "archive" : "library",
    get badge() {
      return t("catalogWorkspace.missing");
    },
    muted: true,
    missing: true,
    catalogNodeType: "library",
    libraryId
  };
}

function materialLibraryCategoryTag(library: MaterialLibrary): string {
  if (library.customTag) return library.customTag;
  return library.materialKind === "mixed"
    ? t("catalogWorkspace.mixed")
    : MATERIAL_TREE_KIND_LABELS[library.materialKind];
}

function skillLibraryCategoryTag(library: SkillLibrary): string {
  return library.customTag ?? SKILL_KIND_TAG_LABELS[library.skillKind];
}

function createMaterialGroupNodes(
  snapshot: CatalogSnapshot
): ResourceTreeNode[] {
  const librariesById = new Map(
    snapshot.materials.map((library) => [library.id, library])
  );
  return snapshot.materialGroups.map((group) => {
    const seenLibraryIds = new Set<string>();
    const memberNodes = group.memberIds.flatMap<ResourceTreeNode>(
      (libraryId) => {
        if (!libraryId || seenLibraryIds.has(libraryId)) {
          return [];
        }
        seenLibraryIds.add(libraryId);
        const library = librariesById.get(libraryId);
        const node = library
          ? createMaterialLibraryNode(library)
          : missingLibraryNode("material", libraryId);
        return [
          {
            ...node,
            ...(library
              ? { categoryTag: materialLibraryCategoryTag(library) }
              : {}),
            groupId: group.id
          }
        ];
      }
    );
    return {
      id: catalogNodeId("material-group", group.id),
      get label() {
        return group.title;
      },
      icon: "folder",
      catalogNodeType: "group",
      groupId: group.id,
      ...(group.isBuiltin
        ? {
            readOnly: true,
            get badge() {
              return t("catalogWorkspace.builtin");
            }
          }
        : {}),
      ...(group.projectRevision === undefined
        ? {}
        : { projectRevision: group.projectRevision }),
      children: memberNodes
    };
  });
}

function createSkillLibraryNode(library: SkillLibrary): ResourceTreeNode {
  return {
    id: library.id,
    get label() {
      return library.title;
    },
    icon: "library",
    catalogNodeType: "library",
    libraryId: library.id,
    readOnly: library.isBuiltin,
    ...(library.isBuiltin
      ? {
          get badge() {
            return t("catalogWorkspace.builtin");
          }
        }
      : {}),
    skillKind: library.skillKind,
    ...(library.customTag ? { customTag: library.customTag } : {}),
    workspaceType: library.skillType,
    // Selecting the library opens its description; only entries are listed.
    selectableBranch: true,
    targetDocumentId: skillOverviewDocumentId(library.id),
    children: [
      ...library.entries.map((entry) => ({
        id: skillEntryDocumentId(library.id, entry.id),
        get label() {
          return entry.title;
        },
        icon: "wand" as const,
        catalogNodeType: "document" as const,
        libraryId: library.id,
        workspaceType: library.skillType,
        catalogEntryId: entry.id,
        readOnly: library.isBuiltin,
        skillKind: library.skillKind,
        stageCategoryId: entry.stageId
      }))
    ]
  };
}

function createSkillDocuments(library: SkillLibrary): WorkspaceDocument[] {
  const libraryLabel = () =>
    `${t("catalogWorkspace.skill")} · ${library.isUnbound ? t("catalogWorkspace.unbound") : (library.customTag ?? SKILL_KIND_LABELS[library.skillKind])}`;
  const readOnly = library.isBuiltin ? { readOnly: true as const } : {};
  return [
    {
      id: skillOverviewDocumentId(library.id),
      domain: "skill",
      get title() {
        return t("catalogWorkspace.libraryDescription2", {
          title: library.title
        });
      },
      get eyebrow() {
        return libraryLabel();
      },
      get path() {
        return [library.title, t("catalogWorkspace.libraryDescription")];
      },
      content: library.overview,
      ...catalogContentState(library, "overviewContentBytes"),
      format: "技能",
      catalogLibraryField: "overview",
      libraryId: library.id,
      ...(library.projectRevision === undefined
        ? {}
        : { catalogProjectRevision: library.projectRevision }),
      skillKind: library.skillKind,
      ...readOnly
    },
    ...library.entries.map((entry) => ({
      id: skillEntryDocumentId(library.id, entry.id),
      domain: "skill" as const,
      get title() {
        return entry.title;
      },
      get eyebrow() {
        return libraryLabel();
      },
      get path() {
        return [library.title, SKILL_STAGE_LABELS[entry.stageId], entry.title];
      },
      content: entry.body,
      ...catalogContentState(entry),
      format: "技能" as const,
      catalogEntryId: entry.id,
      libraryId: library.id,
      ...(library.projectRevision === undefined
        ? {}
        : { catalogProjectRevision: library.projectRevision }),
      skillKind: library.skillKind,
      stageCategoryId: entry.stageId,
      ...readOnly
    }))
  ];
}

function createSkillGroupNodes(snapshot: CatalogSnapshot): ResourceTreeNode[] {
  const librariesById = new Map(
    snapshot.skills.map((library) => [library.id, library])
  );
  return snapshot.skillGroups.map((group) => {
    const seenLibraryIds = new Set<string>();
    const memberNodes = group.memberIds.flatMap<ResourceTreeNode>(
      (libraryId) => {
        if (!libraryId || seenLibraryIds.has(libraryId)) {
          return [];
        }
        seenLibraryIds.add(libraryId);
        const library = librariesById.get(libraryId);
        const node = library
          ? createSkillLibraryNode(library)
          : missingLibraryNode("skill", libraryId);
        return [
          {
            ...node,
            ...(library
              ? { categoryTag: skillLibraryCategoryTag(library) }
              : {}),
            groupId: group.id
          }
        ];
      }
    );
    return {
      id: catalogNodeId("skill-group", group.id),
      get label() {
        return group.title;
      },
      icon: "folder",
      catalogNodeType: "group",
      groupId: group.id,
      ...(group.isBuiltin
        ? {
            readOnly: true,
            get badge() {
              return t("catalogWorkspace.builtin");
            }
          }
        : {}),
      ...(group.projectRevision === undefined
        ? {}
        : { projectRevision: group.projectRevision }),
      children: memberNodes
    };
  });
}

/**
 * Projects the persisted catalog into the renderer's generic resource trees and
 * editor documents. A library owned by a group is shown only inside that group;
 * dissolving or changing the group makes it return to its canonical kind.
 */
export function projectCatalogWorkspace(
  snapshot: CatalogSnapshot
): CatalogWorkspaceProjection {
  const bookProjections = snapshot.books.map(createBookProjection);
  const materialGroupNodes = createMaterialGroupNodes(snapshot);
  const groupedMaterialLibraryIds = new Set(
    snapshot.materialGroups.flatMap((group) => group.memberIds.filter(Boolean))
  );
  const materialKindNodes = snapshot.materials
    .filter(
      (library) =>
        !library.isUnbound && !groupedMaterialLibraryIds.has(library.id)
    )
    .map((library) => ({
      ...createMaterialLibraryNode(library),
      ...(library.isBuiltin
        ? {
            get badge() {
              return t("catalogWorkspace.builtin");
            }
          }
        : {}),
      categoryTag: materialLibraryCategoryTag(library)
    }));
  const skillGroupNodes = createSkillGroupNodes(snapshot);
  const groupedSkillLibraryIds = new Set(
    snapshot.skillGroups.flatMap((group) => group.memberIds.filter(Boolean))
  );
  const diagnosticBookNodes: ResourceTreeNode[] = (
    snapshot.projectDiagnostics ?? []
  )
    .filter(({ kind }) => kind === "deepwrite.book")
    .map((diagnostic) => ({
      id: diagnostic.projectId,
      get label() {
        return t("catalogWorkspace.unreadableBook", {
          projectId: diagnostic.projectId
        });
      },
      icon: "book",
      get badge() {
        return diagnostic.code === "unavailable"
          ? t("catalogWorkspace.unavailable")
          : t("catalogWorkspace.invalidConfiguration");
      },
      muted: true,
      unavailable: true,
      catalogNodeType: "book"
    }));
  const diagnosticSkillNodes: ResourceTreeNode[] = (
    snapshot.projectDiagnostics ?? []
  )
    .filter(({ kind }) => kind === "deepwrite.skill-library")
    .map((diagnostic) => ({
      id: diagnostic.projectId,
      get label() {
        return t("catalogWorkspace.unreadableSkillLibrary", {
          projectId: diagnostic.projectId
        });
      },
      icon: "library",
      get badge() {
        return diagnostic.code === "unavailable"
          ? t("catalogWorkspace.unavailable")
          : t("catalogWorkspace.invalidConfiguration");
      },
      muted: true,
      unavailable: true,
      catalogNodeType: "library",
      libraryId: diagnostic.projectId
    }));
  const diagnosticMaterialNodes: ResourceTreeNode[] = (
    snapshot.projectDiagnostics ?? []
  )
    .filter(({ kind }) => kind === "deepwrite.material-library")
    .map((diagnostic) => ({
      id: diagnostic.projectId,
      get label() {
        return t("catalogWorkspace.unreadableMaterialLibrary", {
          projectId: diagnostic.projectId
        });
      },
      icon: "archive",
      get badge() {
        return diagnostic.code === "unavailable"
          ? t("catalogWorkspace.unavailable")
          : t("catalogWorkspace.invalidConfiguration");
      },
      muted: true,
      unavailable: true,
      catalogNodeType: "library",
      libraryId: diagnostic.projectId
    }));
  const skillKindNodes = snapshot.skills
    .filter(
      (library) => !library.isUnbound && !groupedSkillLibraryIds.has(library.id)
    )
    .map((library) => ({
      ...createSkillLibraryNode(library),
      categoryTag: skillLibraryCategoryTag(library)
    }));

  const unboundNodes = (domain: "material" | "skill"): ResourceTreeNode[] => {
    return (
      domain === "material"
        ? snapshot.materials
            .filter((library) => library.isUnbound)
            .flatMap(
              (library) => createMaterialLibraryNode(library).children ?? []
            )
        : snapshot.skills
            .filter((library) => library.isUnbound)
            .flatMap(
              (library) => createSkillLibraryNode(library).children ?? []
            )
    )
      .filter((node) => node.catalogEntryId)
      .map((node) => ({ ...node, categoryTag: t("catalogWorkspace.unbound") }));
  };
  const resourceSections: ResourceTreeSection[] = [
    {
      id: "creation",
      get label() {
        return t("emptyWorkspaceDocument.workspace");
      },
      icon: "book",
      nodes: [
        ...diagnosticBookNodes,
        ...bookProjections.map(({ node }) => node)
      ]
    },
    {
      id: "skill",
      get label() {
        return t("catalogWorkspace.skillLibrary");
      },
      icon: "library",
      nodes: [
        ...diagnosticSkillNodes,
        ...orderLibraryNodes(
          [...skillGroupNodes, ...skillKindNodes],
          "skill",
          snapshot.libraryOrganization
        ),
        ...unboundNodes("skill")
      ]
    },
    {
      id: "material",
      get label() {
        return t("catalogWorkspace.materialLibrary");
      },
      icon: "archive",
      nodes: [
        ...diagnosticMaterialNodes,
        ...orderLibraryNodes(
          [...materialGroupNodes, ...materialKindNodes],
          "material",
          snapshot.libraryOrganization
        ),
        ...unboundNodes("material")
      ]
    }
  ];
  const workspaceDocuments = [
    ...bookProjections.flatMap(({ documents }) => documents),
    ...snapshot.skills.flatMap(createSkillDocuments),
    ...snapshot.materials.flatMap(createMaterialDocuments)
  ];
  const draftDirectories = bookProjections.flatMap(({ draftDirectory }) =>
    draftDirectory ? [draftDirectory] : []
  );

  return {
    resourceSections,
    workspaceDocuments,
    draftDirectories,
    index: createCatalogWorkspaceProjectionIndex(
      resourceSections,
      workspaceDocuments,
      draftDirectories
    )
  };
}

export const buildCatalogWorkspace = projectCatalogWorkspace;

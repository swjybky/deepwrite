export type IconName =
  | "graph"
  | "archive"
  | "arrow-left"
  | "arrow-up"
  | "attach"
  | "bell"
  | "bold"
  | "book"
  | "brain"
  | "check"
  | "chevron"
  | "close"
  | "copy"
  | "directory"
  | "download"
  | "edit"
  | "external"
  | "eye-off"
  | "file"
  | "float-window"
  | "folder"
  | "globe"
  | "grid"
  | "history"
  | "image"
  | "italic"
  | "keyboard"
  | "ledger"
  | "library"
  | "list"
  | "logo"
  | "mic"
  | "message"
  | "model"
  | "minus"
  | "more"
  | "outline"
  | "layout-agent-editor"
  | "layout-editor-agent"
  | "panel-left"
  | "panel-right"
  | "panel-top"
  | "pin"
  | "play"
  | "pause"
  | "plus"
  | "quote"
  | "redo"
  | "refresh"
  | "replace"
  | "save"
  | "search"
  | "settings"
  | "sparkles"
  | "star"
  | "star-filled"
  | "stop"
  | "terminal"
  | "temperature"
  | "trash"
  | "trending-up"
  | "undo"
  | "user"
  | "logout"
  | "volume"
  | "wand"
  | "filter"
  | "graph-layout"
  | "maximize"
  | "minimize"
  | "fit-view"
  | "sliders"
  | "chevron-down"
  | "agent-sparkle";

import type {
  MysteryDocumentTarget,
  MysteryStageId,
  AcademicBookSubtype,
  AcademicCitationStyle,
  AcademicReferenceCardType,
  LinkedMaterialIdsByKind,
  LinkedSkillIdsByKind,
  LongCharacterGroup,
  MaterialKind,
  MaterialLibraryKind,
  WorkspaceAgentId,
  ShortWorkspaceStageId,
  SkillKind
} from "@deepwrite/contracts";
import type { LongWorkspaceSelection } from "./longWorkspace";

export type DraftFileKind = "brief" | "body" | "state" | "character-state";
export type AcademicZoneId = "foundation" | "framework" | "manuscript";
export type AcademicDocumentKind =
  | "thesis_overview"
  | "terminology"
  | "reference_card"
  | "framework_stage"
  | "section";
export type AcademicTreeCollectionKind =
  | "reference-cards"
  | "framework-stages"
  | "manuscript-root"
  | "manuscript-chapter";

export type ResourceDomain = "creation" | "skill" | "material";

export type ResourceSectionAction =
  | "create-entry"
  | "create"
  | "create-from-template"
  | "choose-open-book"
  | "choose-import-book"
  | "create-group"
  | "import"
  | "open-long-book"
  | "refresh-long-books"
  | "import-portable-long-book"
  | "import-book-share"
  | "import-continuation-long-book"
  | "import-library-package"
  | "import-external-library";

export interface ResourceSectionActionPayload {
  domain: ResourceDomain;
  action: ResourceSectionAction;
}

export type CatalogResourceNodeAction =
  | "organize-entries"
  | "reorder-library"
  | "library-move-up"
  | "library-move-down"
  | "create-entry"
  | "import-external-skills"
  | "rename-library"
  | "duplicate-library"
  | "export-library"
  | "rename-entry"
  | "copy-entry"
  | "paste-entry"
  | "remove-entry"
  | "unregister-library"
  | "delete-library"
  | "edit-group-bindings"
  | "duplicate-group"
  | "export-group"
  | "dissolve-group"
  | "delete-group";

export interface CatalogResourceNodeActionPayload {
  domain: "skill" | "material";
  action: CatalogResourceNodeAction;
  anchorId?: string;
  position?: "before" | "after";
  orderGroupId?: string;
  organizationOperation?: import("@deepwrite/contracts").LibraryStructureOperation;
  node: ResourceTreeNode;
}

export interface CatalogLibraryEntryDragPayload {
  domain: "skill" | "material";
  sourceLibraryId: string;
  entryId: string;
  targetLibraryId: string;
  beforeEntryId?: string;
  targetStageId?: import("@deepwrite/contracts").MaterialStageId;
}

export interface CreationBookDragPayload {
  sourceId: string;
  targetId: string;
  position: "before" | "after";
}

export type CreationTreeReorderPayload =
  | {
      kind: "short-plot-stage";
      bookId: string;
      stageId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "short-character-item";
      bookId: string;
      itemId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "short-draft-section";
      bookId: string;
      sectionId: string;
      anchorSectionId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-worldbuilding-category";
      bookId: string;
      categoryId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-worldbuilding-item";
      bookId: string;
      categoryId: string;
      itemId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-character-group";
      bookId: string;
      groupId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-character";
      bookId: string;
      groupId: string;
      characterId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-volume";
      bookId: string;
      volumeId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-plot-point";
      bookId: string;
      volumeId: string;
      plotPointId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "long-draft-chapter";
      bookId: string;
      volumeId: string;
      chapterCardId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "academic-framework-stage";
      bookId: string;
      stageId: string;
      anchorId: string;
      position: "before" | "after";
    }
  | {
      kind: "academic-chapter";
      bookId: string;
      chapterId: string;
      anchorChapterId: string;
      position: "before" | "after";
    }
  | {
      kind: "academic-section";
      bookId: string;
      sectionId: string;
      anchorSectionId: string;
      position: "before" | "after";
    }
  | {
      kind: "mystery-item";
      bookId: string;
      itemKind: "truth_doc" | "role" | "act" | "clue_round";
      id: string;
      anchorId: string;
      position: "before" | "after";
    };

export type {
  LongBookResourceNodeAction,
  LongBookResourceNodeActionPayload
} from "./longBookAction";

export type LongTreeCollectionKind =
  "worldbuilding-item" | "character" | "volume" | "plot-point";

export interface LongTreeCollectionTarget {
  kind: LongTreeCollectionKind;
  parentId?: string;
}

export interface LongTreeItemTarget {
  kind: LongTreeCollectionKind;
  id: string;
  parentId?: string;
}

export type LongTreeItemAction = "move-up" | "move-down" | "delete";

export type BookResourceDialogMode =
  "manage-structure" | "rename" | "duplicate" | "remove" | "delete" | "bind";

export interface ResourceTreeNode {
  canMoveLibraryUp?: boolean;
  canMoveLibraryDown?: boolean;
  id: string;
  label: string;
  icon?: IconName;
  /** Allows a node with children to remain a selectable workspace context. */
  selectableBranch?: boolean;
  /** The real editor document represented by a synthetic navigation node. */
  targetDocumentId?: string;
  /** Overrides the stage-default short workspace agent for this navigation node. */
  shortAgentId?: WorkspaceAgentId;
  /** Identifies the expert-draft section selected by this navigation node. */
  expertSectionId?: string;
  /** Identifies a short/script enabled plot stage represented by this node. */
  plotStageId?: string;
  /** Identifies a short/script character item represented by this node. */
  characterItemId?: string;
  /** Marks the selectable character directory in list mode. */
  characterDirectory?: boolean;
  /** Identifies the virtual draft directory represented by this navigation node. */
  draftDirectoryId?: string;
  /** The paired brief/state editor documents for an academic manuscript section node. */
  briefDocumentId?: string;
  stateDocumentId?: string;
  /** The paired character-state editor document for a draft section node. */
  characterStateDocumentId?: string;
  categoryTag?: string;
  badge?: string;
  muted?: boolean;
  readOnly?: boolean;
  missing?: boolean;
  unavailable?: boolean;
  children?: ResourceTreeNode[];
  boundSkillLibraryIds?: string[];
  boundMaterialLibraryIds?: string[];
  boundSkillLibraryIdsByKind?: LinkedSkillIdsByKind;
  boundMaterialLibraryIdsByKind?: LinkedMaterialIdsByKind;
  projectRevision?: number;
  /** Explicitly carries the owning creative workspace type for type-specific UI. */
  workspaceType?:
    "short" | "script" | "long" | "academic" | "wemedia" | "mystery";
  academicSubtype?: AcademicBookSubtype;
  citationStyle?: AcademicCitationStyle;
  academicZone?: AcademicZoneId;
  academicCollection?: {
    kind: AcademicTreeCollectionKind;
    bookId: string;
    chapterId?: string;
    chapterTitle?: string;
  };
  academicCardItem?: {
    bookId: string;
    cardId: string;
    citeKey: string;
    cardType: AcademicReferenceCardType;
    title: string;
  };
  academicChapterItem?: {
    bookId: string;
    chapterId: string;
    title: string;
    moveUpDisabled: boolean;
    moveDownDisabled: boolean;
  };
  academicFrameworkStageItem?: {
    bookId: string;
    stageId: string;
  };
  academicSectionItem?: {
    bookId: string;
    sectionId: string;
    title: string;
    wordCountRequirement: string;
    chapterId?: string;
    moveUpDisabled: boolean;
    moveDownDisabled: boolean;
    deletable: boolean;
  };
  /** Long books use a separate store and intentionally do not inherit short-book actions. */
  longBookId?: string;
  /** Mystery books use a dedicated 5-stage workspace store. */
  mysteryBookId?: string;
  mysteryTarget?: MysteryDocumentTarget;
  mysteryStage?: MysteryStageId;
  mysteryCollection?: "truth_doc" | "role" | "act" | "clue_round";
  mysteryItem?: {
    kind: "truth_doc" | "role" | "act" | "clue_round";
    id: string;
    title: string;
    tag?: string | undefined;
    renameDisabled?: boolean;
    moveUpDisabled: boolean;
    moveDownDisabled: boolean;
    deleteDisabled: boolean;
  };
  /** Long-form navigation nodes reuse the standard resource tree styling. */
  longWorkspaceSelection?: LongWorkspaceSelection;
  /** Identifies one of the fixed long-form character folders. */
  longCharacterGroup?: LongCharacterGroup;
  /** Identifies a long-form worldbuilding category node. */
  longWorldbuildingCategoryId?: string;
  /** True when a long-form draft chapter is already recorded in the continuity ledger. */
  longDraftChapterRecorded?: boolean;
  /** True when a long-form volume contains chapters recorded in the continuity ledger. */
  longVolumeHasRecordedChapters?: boolean;
  /** Identifies a long-form draft volume folder that can add a manuscript section. */
  longDraftVolumeId?: string;
  /** Identifies a left-tree collection whose parent row can create an item. */
  longTreeCollection?: LongTreeCollectionTarget;
  /** Identifies a mutable long-form item rendered inside a left-tree collection. */
  longTreeItem?: LongTreeItemTarget;
  /** Identifies a continuity ledger row and whether it is the current tail. */
  longLedgerCommit?: {
    id: string;
    deletable: boolean;
  };
  catalogNodeType?:
    | "book"
    | "long-book"
    | "mystery-book"
    | "library"
    | "group"
    | "category"
    | "document";
  libraryId?: string;
  groupId?: string;
  materialKind?: MaterialLibraryKind;
  skillKind?: SkillKind;
  customTag?: string;
  stageCategoryId?: string;
  catalogEntryId?: string;
  parentGenre?: string;
  subGenre?: string;
}

export interface ResourceTreeSection {
  id: ResourceDomain;
  label: string;
  icon: IconName;
  nodes: ResourceTreeNode[];
}

export interface WorkspaceDocument {
  id: string;
  domain: ResourceDomain;
  title: string;
  eyebrow: string;
  path: string[];
  content: string;
  readOnly?: boolean;
  format?: "正文" | "设定" | "技能" | "素材" | "账本";
  workspaceId?: string;
  workspaceType?: "short" | "script" | "academic" | "wemedia" | "mystery";
  workspaceTitle?: string;
  workspaceCategories?: string[];
  stageId?: ShortWorkspaceStageId;
  plotStageDescription?: string;
  plotStageOrder?: number;
  shortAgentId?: WorkspaceAgentId;
  expertSectionId?: string;
  characterItemId?: string;
  characterItemOrder?: number;
  characterFileKind?: "overview" | "item";
  expertSectionOrder?: number;
  expertWordCountRequirement?: string;
  draftDirectoryId?: string;
  draftFileKind?: DraftFileKind;
  academicZone?: AcademicZoneId;
  academicDocKind?: AcademicDocumentKind;
  academicSubtype?: AcademicBookSubtype;
  citationStyle?: AcademicCitationStyle;
  academicCardId?: string;
  academicCiteKey?: string;
  academicCardType?: AcademicReferenceCardType;
  academicChapterId?: string;
  academicChapterTitle?: string;
  catalogDocumentId?: string;
  catalogEntryId?: string;
  /** Identifies a fixed library manifest field projected as an editor document. */
  catalogLibraryField?: "overview";
  catalogProjectRevision?: number;
  /** UTF-8 size from a metadata-only Catalog index. */
  catalogContentBytes?: number;
  /** Metadata revision used to invalidate the on-demand body LRU. */
  catalogContentStamp?: string;
  /** False until the body has been fetched through catalog.readDocument. */
  catalogContentLoaded?: boolean;
  libraryId?: string;
  materialKind?: MaterialKind;
  skillKind?: SkillKind;
  stageCategoryId?: string;
  parentGenre?: string;
  subGenre?: string;
}

export interface EditorDraftState {
  title: string;
  content: string;
  dirty: boolean;
  /** Orders Core recovery and the synchronous window-teardown fallback. */
  recoveryUpdatedAt?: string;
  /** Hash of the on-disk content from which this draft was first edited. */
  baseRevision?: string;
  /** Manifest revision captured when editing started. */
  baseProjectRevision?: number;
}

export type DialogMode =
  | "directory"
  | "long-book-analysis"
  | "long-book-decomposition"
  | "long-material-pack"
  | "revision-analysis"
  | "short-book-analysis"
  | "style-comparison"
  | "book-identity";

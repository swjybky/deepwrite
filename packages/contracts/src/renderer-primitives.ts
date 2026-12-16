// Zero-Zod runtime constants, defaults, and pure helpers needed by Renderer
// startup (`WorkspaceShell` / `app-ready`). Domain contract modules re-export
// these symbols so every rule keeps a single source of truth without pulling
// the Zod runtime into the Renderer's initial startup graph.

import {
  BUILTIN_AGENT_METADATA,
  DEFAULT_LONG_AGENT_WELCOME_SHORTCUTS
} from "./builtin-agent-metadata";
import { LONG_AGENT_SYSTEM_PROMPTS } from "./agent-prompts/long";
import {
  DEFAULT_MATERIAL_LIBRARY_AGENT_SKILLS,
  DEFAULT_MATERIAL_LIBRARY_AGENT_SYSTEM_PROMPT,
  DEFAULT_SKILL_LIBRARY_AGENT_SKILLS,
  DEFAULT_SKILL_LIBRARY_AGENT_SYSTEM_PROMPT
} from "./library-agent-defaults";
import { createDefaultContextCompactionSettings } from "./session/context-compaction-defaults";
import { conversationPromptTokenLimit } from "./session/prompt-budget";
import {
  DEFAULT_SCRIPT_SYSTEM_PROMPT,
  DEFAULT_SHORT_SYSTEM_PROMPT
} from "./writing-agent-prompts";
import type { ShortAgentSubagentDefinition } from "./agent-team";
import type {
  AgentTeamCatalogSnapshot,
  AgentTeamProfile,
  EnabledAgentTeamIds
} from "./agent-team-catalog";
import type {
  AppearanceColorScheme,
  AppearanceCustomFontId,
  AppearanceEditorFontFamily,
  AppearanceFontFamilyOption,
  AppearanceSettings,
  AppearanceThemeConfig,
  AppearanceUiFontFamily
} from "./appearance";
import type { BodyTextFormats } from "./body-text-format";
import type { BookImageReference } from "./book-images";
import type { CreativePlotStage } from "./catalog/plot-stages";
import type {
  EditorToolbarButtonId,
  EditorToolbarSettings,
  EditorToolbarVisibility
} from "./editor-toolbar";
import type { GeneralSettings, TextViewMode } from "./general-settings";
import type {
  LibraryAgentDomain,
  LibraryAgentProfile,
  LibraryAgentReadAccess
} from "./library-agent";
import type { LongAgentSettings } from "./long-agent-settings";
import type {
  LongAgentId,
  LongAgentProfile,
  LongWorkspaceRoot
} from "./long-workspace/agents";
import type { LongCharacterType } from "./long-workspace/characters";
import type { LongMarkdownFileReference } from "./long-workspace/ids";
import type { LongLedgerCommitIndexEntry } from "./long-workspace/ledger-index-entry";
import type { LongWorkspaceIndexSnapshot } from "./long-workspace/index-validation";
import type { LongWorkspaceNavigationSnapshot } from "./long-workspace/navigation";
import type { ModelKind } from "./model-configuration";
import type { MoreFeaturesSettings } from "./more-features-settings";
import type {
  MysteryBookManifest,
  MysteryDocumentTarget
} from "./mystery/manifest";
import type {
  ScriptAgentReadAccess,
  ScriptAgentWelcomeShortcuts,
  ScriptWorkspaceAgentProfile,
  ScriptWorkspaceAgentSettings
} from "./script-agent-settings";
import type {
  ScriptWorkspaceAgentId,
  ScriptWorkspaceStageId
} from "./script-workspace";
import type { ShortAgentReadAccess } from "./short-agent-read-access";
import type {
  ShortAgentWelcomeShortcuts,
  ShortWorkspaceAgentId,
  ShortWorkspaceAgentProfile,
  ShortWorkspaceAgentSettings,
  ShortWorkspaceStageId
} from "./workspace";

// --- Appearance ---
export const APPEARANCE_FONT_SIZE_LIMITS = {
  uiFontSize: { min: 10, max: 24 },
  editorFontSize: { min: 10, max: 40 },
  codeFontSize: { min: 10, max: 24 }
} as const;

export const DEFAULT_APPEARANCE_UI_FONT_SIZE = 14;
export const DEFAULT_APPEARANCE_CODE_FONT_SIZE = 13;

export const APPEARANCE_CUSTOM_FONT_MAX_FILES_PER_INSTALL = 20;
export const APPEARANCE_CUSTOM_FONT_MAX_FILE_BYTES = 64 * 1024 * 1024;
export const APPEARANCE_CUSTOM_FONT_MAX_COUNT = 100;
export const APPEARANCE_CUSTOM_FONT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
export const APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH = 100;

export const APPEARANCE_UI_FONT_FAMILIES = ["system", "sans", "yuan"] as const;
export const APPEARANCE_EDITOR_FONT_FAMILIES = [
  "song",
  "kai",
  "fangsong",
  "sans",
  "yuan"
] as const;

export const DEFAULT_APPEARANCE_UI_FONT_FAMILY: AppearanceUiFontFamily =
  "system";
export const DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY: AppearanceEditorFontFamily =
  "song";

export const APPEARANCE_FONT_FAMILY_LABELS = {
  system: "系统默认",
  sans: "黑体",
  song: "宋体",
  kai: "楷体",
  fangsong: "仿宋",
  yuan: "圆体"
} as const;

export const APPEARANCE_UI_FONT_STACKS = {
  system:
    'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  sans: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif',
  yuan: '"Yuanti SC", "YouYuan", "PingFang SC", "Microsoft YaHei", sans-serif'
} as const satisfies Record<AppearanceUiFontFamily, string>;

export const APPEARANCE_EDITOR_FONT_STACKS = {
  song: '"Songti SC", "SimSun", "Noto Serif SC", Georgia, serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", serif',
  fangsong: '"STFangsong", "FangSong", "KaiTi", serif',
  sans: APPEARANCE_UI_FONT_STACKS.sans,
  yuan: APPEARANCE_UI_FONT_STACKS.yuan
} as const satisfies Record<AppearanceEditorFontFamily, string>;

const APPEARANCE_CUSTOM_FONT_ID_PATTERN = /^font_[\da-f]{64}$/u;

export function isAppearanceCustomFontId(
  value: unknown
): value is AppearanceCustomFontId {
  return (
    typeof value === "string" && APPEARANCE_CUSTOM_FONT_ID_PATTERN.test(value)
  );
}

export function appearanceCustomFontCssFamily(
  rawId: AppearanceCustomFontId
): string {
  if (!isAppearanceCustomFontId(rawId)) {
    throw new Error(`Invalid appearance custom font id: ${String(rawId)}`);
  }
  return `DeepWriteCustom_${rawId.slice("font_".length)}`;
}

export function appearanceCustomFontSourceUrl(
  rawId: AppearanceCustomFontId
): string {
  if (!isAppearanceCustomFontId(rawId)) {
    throw new Error(`Invalid appearance custom font id: ${String(rawId)}`);
  }
  return `deepwrite-font://asset/${rawId}`;
}

export function resolveAppearanceUiFontStack(
  family: string | undefined
): string {
  if (isAppearanceCustomFontId(family)) {
    return `"${appearanceCustomFontCssFamily(family)}", ${APPEARANCE_UI_FONT_STACKS[DEFAULT_APPEARANCE_UI_FONT_FAMILY]}`;
  }
  if (family && family in APPEARANCE_UI_FONT_STACKS) {
    return APPEARANCE_UI_FONT_STACKS[family as AppearanceUiFontFamily];
  }
  return APPEARANCE_UI_FONT_STACKS[DEFAULT_APPEARANCE_UI_FONT_FAMILY];
}

export function resolveAppearanceEditorFontStack(
  family: string | undefined
): string {
  if (isAppearanceCustomFontId(family)) {
    return `"${appearanceCustomFontCssFamily(family)}", ${APPEARANCE_EDITOR_FONT_STACKS[DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY]}`;
  }
  if (family && family in APPEARANCE_EDITOR_FONT_STACKS) {
    return APPEARANCE_EDITOR_FONT_STACKS[family as AppearanceEditorFontFamily];
  }
  return APPEARANCE_EDITOR_FONT_STACKS[DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY];
}

export function listAppearanceUiFontFamilyOptions(): Array<
  AppearanceFontFamilyOption<AppearanceUiFontFamily>
> {
  return APPEARANCE_UI_FONT_FAMILIES.map((value) => ({
    value,
    label: APPEARANCE_FONT_FAMILY_LABELS[value],
    stack: APPEARANCE_UI_FONT_STACKS[value]
  }));
}

export function listAppearanceEditorFontFamilyOptions(): Array<
  AppearanceFontFamilyOption<AppearanceEditorFontFamily>
> {
  return APPEARANCE_EDITOR_FONT_FAMILIES.map((value) => ({
    value,
    label: APPEARANCE_FONT_FAMILY_LABELS[value],
    stack: APPEARANCE_EDITOR_FONT_STACKS[value]
  }));
}

export function createDefaultAppearanceTheme(
  scheme: AppearanceColorScheme
): AppearanceThemeConfig {
  if (scheme === "dark") {
    return {
      preset: "codex",
      accent: "#5EACFF",
      background: "#17191C",
      foreground: "#F3F4F6",
      uiFontSize: DEFAULT_APPEARANCE_UI_FONT_SIZE,
      editorFontSize: 15,
      codeFontSize: DEFAULT_APPEARANCE_CODE_FONT_SIZE,
      translucentSidebar: true
    };
  }
  return {
    preset: "codex",
    accent: "#339CFF",
    background: "#FFFFFF",
    foreground: "#1A1C1F",
    uiFontSize: DEFAULT_APPEARANCE_UI_FONT_SIZE,
    editorFontSize: 15,
    codeFontSize: DEFAULT_APPEARANCE_CODE_FONT_SIZE,
    translucentSidebar: true
  };
}

export function createDefaultAppearanceSettings(): AppearanceSettings {
  return {
    mode: "system",
    light: createDefaultAppearanceTheme("light"),
    dark: createDefaultAppearanceTheme("dark"),
    uiFontFamily: DEFAULT_APPEARANCE_UI_FONT_FAMILY,
    editorFontFamily: DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY
  };
}

// --- Book Images ---
export const DEFAULT_WEMEDIA_STAGES = [
  {
    id: "topic",
    title: "选题",
    role: "topic",
    description:
      "明确目标读者、核心观点、切入角度，并整理带出处的案例与数据资料。",
    enabled: true,
    builtin: true
  },
  {
    id: "outline",
    title: "提纲",
    role: "outline",
    description:
      "规划备选标题、开头切入思路、主体论点与资料对应关系，以及结尾收束方向。",
    enabled: true,
    builtin: true
  },
  {
    id: "body",
    title: "正文",
    role: "body",
    description: "完成文章正文写作与配图；发布导出时默认仅导出本阶段内容。",
    enabled: true,
    builtin: true
  }
] as const satisfies readonly import("./wemedia-book").WeMediaStage[];

export const BOOK_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const BOOK_IMAGE_MAX_SELECTION = 10;
export const BOOK_IMAGE_PATH_PATTERN =
  /^images\/[^/\\\s)]{1,120}\.(?:png|jpe?g)$/u;

export function isBookImagePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    BOOK_IMAGE_PATH_PATTERN.test(value) &&
    !/[\u0000-\u001f\u007f]/u.test(value) &&
    !value.includes("..")
  );
}

export function parseBookImageLine(
  line: string
): BookImageReference | undefined {
  const match =
    /^!\[([^\]\n]{0,200})\]\((images\/[^/\\\s)]{1,120}\.(?:png|jpe?g))\)$/u.exec(
      line.trim()
    );
  if (!match || !isBookImagePath(match[2])) return undefined;
  return { path: match[2]!, alt: match[1]! };
}

// --- Catalog Kinds & Plot Stages ---
export const CATALOG_PROJECT_MAX_CONTENT_ITEMS = 4_096;
export const CATALOG_LIBRARY_ENTRY_MAX_CHARACTERS = 40_000;
export const CATALOG_LIBRARY_OVERVIEW_MAX_CHARACTERS = 40_000;

export const MATERIAL_KINDS = [
  "character",
  "gimmick",
  "plot",
  "draft",
  "other"
] as const;

export const SKILL_KINDS = ["general", "plot", "style", "other"] as const;

export const MATERIAL_STAGE_IDS = [
  "gimmick",
  "character",
  "pacing",
  "intro",
  "plot_refine",
  "draft_excerpt",
  "other"
] as const;

export const SKILL_STAGE_IDS = [
  "character_design",
  "plot_design",
  "outline",
  "draft",
  "expert_section_writer"
] as const;

export const DEFAULT_CREATIVE_PLOT_STAGES = [
  {
    id: "worldbuilding",
    title: "世界观",
    description:
      "建立故事发生的世界背景、规则体系、地理时空、势力组织、科技或超自然设定，以及会影响人物选择与冲突推进的关键背景约束。只写服务于情节的设定，避免百科式堆砌；与已确认人物、剧情事实保持一致。"
  },
  {
    id: "plot_design",
    title: "剧情设计",
    description:
      "设计核心命题、人物目标、主要冲突、因果链、关键转折、真实时间线和结局兑现。每个重要情节点都要明确触发原因、人物选择、直接后果与后续压力，并区分故事真实时间线和读者看到的信息顺序。"
  },
  {
    id: "intro_design",
    title: "导语设计",
    description:
      "设计书名建议、开篇导语和前十秒钩子。导语必须与主线事实一致，建立人物处境、阅读期待与悬念，但不能替代完整剧情设计，也不能提前泄露尚不该公开的信息。"
  },
  {
    id: "plot_refine",
    title: "剧情细化",
    description:
      "把已确认剧情细化为可供正文直接执行的场景链、节拍、信息投放、人物选择、情绪推进、伏笔与回收。内容应具体到可写场景，同时保持因果、转折、人物状态与结局承诺一致，不直接写成小说正文。"
  },
  {
    id: "narrative_perspective",
    title: "叙事视角",
    description:
      "确定叙事人称、主要视角角色、时态、叙事距离与语言基调；明确读者和各人物在不同阶段的知识边界、可感知信息及视角切换规则，避免越过当前视角泄露未知事实。"
  },
  {
    id: "outline",
    title: "大纲",
    description:
      "把人物与全部剧情结构整理为可直接指导分节写作的完整大纲。保留已确认的人物、因果、时间线、关键情节和结局；列出全文定位、主线目标、核心冲突、正文小节总数与顺序，以及每节标题、字数、出场人物、场景、起始状态、详细剧情、关键选择、转折、信息投放、结尾钩子、人物状态变化和伏笔回收。发现冲突时应标明并采用最小改动方案。"
  }
] as const satisfies readonly CreativePlotStage[];

export function createDefaultCreativePlotStages(): CreativePlotStage[] {
  return DEFAULT_CREATIVE_PLOT_STAGES.map((stage) => ({ ...stage }));
}

// --- Body Text, Editor Toolbar, More Features, General Settings ---
export function createDefaultBodyTextFormats(): BodyTextFormats {
  return {
    short: "flush-spaced",
    script: "flush-spaced",
    long: "flush-spaced"
  };
}

export const EDITOR_TOOLBAR_BUTTON_IDS = [
  "edit",
  "preview",
  "undo",
  "redo",
  "find",
  "replace",
  "versions",
  "manualEdit",
  "format",
  "outline",
  "aiQuickPrompts",
  "float",
  "readAloud"
] as const;

export const EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS = 50;
export const EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH = 60;
export const EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH = 8_000;

export function createDefaultEditorToolbarVisibility(): EditorToolbarVisibility {
  return {
    edit: true,
    preview: true,
    undo: true,
    redo: true,
    find: true,
    replace: true,
    versions: true,
    manualEdit: true,
    format: true,
    outline: true,
    aiQuickPrompts: true,
    float: true,
    readAloud: true
  };
}

export function normalizeEditorToolbarVisibility(
  visibility: EditorToolbarVisibility,
  preferredMode: TextViewMode = "edit"
): EditorToolbarVisibility {
  if (visibility.edit || visibility.preview) {
    return { ...visibility };
  }
  return preferredMode === "preview"
    ? { ...visibility, preview: true }
    : { ...visibility, edit: true };
}

export function resolveEffectiveTextViewMode(
  mode: TextViewMode,
  visibility: Pick<EditorToolbarVisibility, "edit" | "preview">
): TextViewMode {
  if (visibility.edit && !visibility.preview) return "edit";
  if (!visibility.edit && visibility.preview) return "preview";
  if (!visibility.edit && !visibility.preview) return "edit";
  return mode;
}

export function isEditorToolbarButtonHideLocked(
  visibility: Pick<EditorToolbarVisibility, "edit" | "preview">,
  id: EditorToolbarButtonId
): boolean {
  if (id === "edit") return visibility.edit && !visibility.preview;
  if (id === "preview") return visibility.preview && !visibility.edit;
  return false;
}

export function createDefaultEditorToolbarSettings(): EditorToolbarSettings {
  return {
    visibility: createDefaultEditorToolbarVisibility(),
    aiPrompts: []
  };
}

export const MORE_FEATURE_IDS = [
  "chat-assistant",
  "skill-marketplace",
  "agent-team-marketplace",
  "short-book-analysis",
  "long-book-analysis",
  "device-sync",
  "long-book-decomposition",
  "long-material-pack",
  "revision-analysis",
  "style-comparison",
  "book-identity",
  "cloud-backup",
  "zhuque-detection",
  "dw-preset-workbench"
] as const;

export function createDefaultMoreFeaturesSettings(): MoreFeaturesSettings {
  return MORE_FEATURE_IDS.map((id) => ({
    id,
    visible:
      id === "chat-assistant" ||
      id === "skill-marketplace" ||
      id === "agent-team-marketplace" ||
      id === "short-book-analysis" ||
      id === "long-book-analysis" ||
      id === "device-sync" ||
      id === "dw-preset-workbench"
  }));
}

export const PROMPT_ATTACHMENT_MAX_ITEMS = 8;
export const PROMPT_TEXT_ATTACHMENT_DEFAULT_CONTENT_LENGTH = 100_000;
export const PROMPT_TEXT_ATTACHMENT_MAX_CONTENT_LENGTH = 200_000;
export const PROMPT_TEXT_ATTACHMENTS_MAX_CONTENT_LENGTH = 200_000;
export const PROMPT_IMAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const PROMPT_IMAGE_ATTACHMENTS_MAX_BYTES = 25 * 1024 * 1024;

export function maxTextAttachmentCharactersForBudget(
  budgetTokens: number
): number {
  return Math.min(
    PROMPT_TEXT_ATTACHMENTS_MAX_CONTENT_LENGTH,
    conversationPromptTokenLimit(budgetTokens)
  );
}

export function createDefaultGeneralSettings(): GeneralSettings {
  return {
    permissionMode: "auto-approve",
    autoSave: true,
    versionHistoryEnabled: false,
    language: "auto",
    showInMenuBar: true,
    taskNotification: false,
    externalControlEnabled: false,
    showContextUsage: true,
    textAttachmentMaxCharacters: PROMPT_TEXT_ATTACHMENT_DEFAULT_CONTENT_LENGTH,
    contextCompaction: createDefaultContextCompactionSettings(),
    useNetworkProxy: false,
    experimentalAntigravity: true,
    experimentalAntigravitySystemProxy: true,
    experimentalDwPreset: true,
    workspacePaneLayout: "agent-editor",
    defaultTextViewMode: "edit",
    bodyTextFormats: createDefaultBodyTextFormats(),
    editorToolbar: createDefaultEditorToolbarSettings(),
    moreFeatures: createDefaultMoreFeaturesSettings()
  };
}

// --- Session Limits & Runtime Constants ---
export const ATTACHED_CONTEXT_MAX_ITEMS = 64;
export const ATTACHED_CONTEXT_MAX_CONTENT_LENGTH = 100_000;

export const PROPOSAL_SETTLEMENT_MAX_ITEMS = 40;
export const PROPOSAL_SETTLEMENT_TITLE_MAX_LENGTH = 240;
export const PROPOSAL_SETTLEMENT_TEXT_MAX_LENGTH = 300;

export const WRITE_APPROVAL_QUESTION_ID = "write_approval";
export const WRITE_APPROVAL_MAX_TOOL_CALLS = 64;
export const WRITE_APPROVAL_EDITED_TEXT_MAX_LENGTH = 20_000;

// --- Models ---
export const DEEPWRITE_SITE_OFFICIAL_MODEL_ID_PREFIX =
  "deepwrite-site-official-";

export function resolveModelKind(model: {
  modelKind?: ModelKind | undefined;
}): ModelKind {
  return model.modelKind === "jev" ? "jev" : "llm";
}

export function isJevModel(model: {
  modelKind?: ModelKind | undefined;
}): boolean {
  return resolveModelKind(model) === "jev";
}

export function isTextGenerationModel(model: {
  modelKind?: ModelKind | undefined;
}): boolean {
  return resolveModelKind(model) === "llm";
}

export function isDeepWriteSiteOfficialModel(
  model: string | { id: string } | { configId: string }
): boolean {
  const id =
    typeof model === "string"
      ? model
      : "id" in model
        ? model.id
        : model.configId;
  return id.startsWith(DEEPWRITE_SITE_OFFICIAL_MODEL_ID_PREFIX);
}

// --- Renderer State Keys ---
export const RENDERER_STATE_KEY_MAX_LENGTH = 240;
const HISTORY_KEY_PREFIX = "conversation-history:";
const HASH_OFFSET = 0xcbf29ce484222325n;
const HASH_PRIME = 0x100000001b3n;
const HASH_MASK = 0xffffffffffffffffn;

function stableKeyHash(value: string): string {
  let hash = HASH_OFFSET;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = (hash * HASH_PRIME) & HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

export function conversationHistoryKeyFor(logicalKey: string): string {
  const normalized = logicalKey.trim();
  const encoded = encodeURIComponent(normalized);
  const direct = `${HISTORY_KEY_PREFIX}${encoded}`;
  if (direct.length <= RENDERER_STATE_KEY_MAX_LENGTH) return direct;
  const suffix = `~${stableKeyHash(normalized)}`;
  const prefixLength =
    RENDERER_STATE_KEY_MAX_LENGTH - HISTORY_KEY_PREFIX.length - suffix.length;
  const prefix = encoded.slice(0, prefixLength).replace(/%[0-9A-Fa-f]?$/u, "");
  return `${HISTORY_KEY_PREFIX}${prefix}${suffix}`;
}

// --- Agent Team Resolution ---
export const SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH = 120;
export const SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH = 80;

type ActiveTeamCatalog = Pick<
  AgentTeamCatalogSnapshot,
  "enabledTeamIds" | "teams" | "bookBindings"
>;
type ActiveTeamProfile = AgentTeamCatalogSnapshot["teams"][number];

export interface ActiveAgentTeams {
  /** `bound` never falls back to the enabled team, even with no teams left. */
  source: "enabled" | "bound";
  teams: ActiveTeamProfile[];
}

/** A pending selection in the binding dialog follows the same order as a saved one. */
export function boundAgentTeams(
  teams: readonly ActiveTeamProfile[],
  workspaceType: ActiveTeamProfile["workspaceType"],
  boundIds: readonly string[]
): ActiveAgentTeams {
  return {
    source: "bound",
    teams: boundIds.flatMap((id) =>
      teams.filter(
        (team) => team.id === id && team.workspaceType === workspaceType
      )
    )
  };
}

export function activeAgentTeams(
  catalog: ActiveTeamCatalog,
  workspaceType: ActiveTeamProfile["workspaceType"],
  bookId: string | undefined
): ActiveAgentTeams {
  const boundIds = bookId ? catalog.bookBindings?.[bookId] : undefined;
  if (boundIds?.length) {
    return boundAgentTeams(catalog.teams, workspaceType, boundIds);
  }
  const enabledId = catalog.enabledTeamIds[workspaceType];
  return {
    source: "enabled",
    teams: catalog.teams.filter(
      (team) => team.id === enabledId && team.workspaceType === workspaceType
    )
  };
}

function uniqueMemberIdentity(
  member: ShortAgentSubagentDefinition,
  teamName: string,
  usedIds: ReadonlySet<string>,
  usedNames: ReadonlySet<string>
): Pick<ShortAgentSubagentDefinition, "id" | "name"> {
  let id = member.id;
  for (let copy = 2; usedIds.has(id.toLocaleLowerCase()); copy += 1) {
    const suffix = `-${copy}`;
    id = `${member.id.slice(0, SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH - suffix.length)}${suffix}`;
  }
  const clipped = (value: string, suffix: string): string =>
    `${value.slice(0, SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH - suffix.length).trimEnd()}${suffix}`;
  let name = member.name;
  if (usedNames.has(name.toLocaleLowerCase())) {
    name = clipped(member.name, `（${teamName}）`);
  }
  for (let copy = 2; usedNames.has(name.toLocaleLowerCase()); copy += 1) {
    name = clipped(member.name, `（${teamName} ${copy}）`);
  }
  return { id, name };
}

export function activeAgentTeamMembers(
  active: ActiveAgentTeams,
  parentAgentId: string
): ShortAgentSubagentDefinition[] {
  return activeAgentTeamRoster(active, parentAgentId).members;
}

interface AgentTeamMemberGroup {
  teamName: string;
  memberIds: string[];
}

export interface AgentTeamRoster {
  members: ShortAgentSubagentDefinition[];
  usage: (AgentTeamMemberGroup & { instructions: string })[];
}

/** Keep each team's guidance tied to its members after merging and renaming. */
export function activeAgentTeamRoster(
  active: ActiveAgentTeams,
  parentAgentId: string
): AgentTeamRoster & { groups: AgentTeamMemberGroup[] } {
  const members: ShortAgentSubagentDefinition[] = [];
  const usage: AgentTeamRoster["usage"] = [];
  const groups: AgentTeamMemberGroup[] = [];
  const seen = new Map<string, string>();
  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  for (const team of active.teams) {
    const candidates: readonly {
      parentAgentId: string;
      subagents: readonly ShortAgentSubagentDefinition[];
    }[] = team.settings.teams;
    const subagents = candidates.find(
      (candidate) => candidate.parentAgentId === parentAgentId
    )?.subagents;
    const memberIds: string[] = [];
    for (const member of subagents ?? []) {
      if (!member.enabled) continue;
      const fingerprint = JSON.stringify(member);
      const existingId = seen.get(fingerprint);
      if (existingId) {
        memberIds.push(existingId);
        continue;
      }
      const identity = uniqueMemberIdentity(
        member,
        team.name,
        usedIds,
        usedNames
      );
      usedIds.add(identity.id.toLocaleLowerCase());
      usedNames.add(identity.name.toLocaleLowerCase());
      seen.set(fingerprint, identity.id);
      memberIds.push(identity.id);
      members.push({ ...member, ...identity });
    }
    if (!memberIds.length) continue;
    // Teams without usage instructions still appear in #. Shared members
    // keep the same callable identity in each of their teams.
    const group = { teamName: team.name, memberIds };
    groups.push(group);
    const instructions = team.settings.usageInstructions?.trim();
    if (instructions) usage.push({ ...group, instructions });
  }
  return { members, usage, groups };
}

export function withAgentTeamEnabled(
  enabledTeamIds: EnabledAgentTeamIds,
  team: Pick<AgentTeamProfile, "id" | "workspaceType">,
  enabled: boolean
): EnabledAgentTeamIds {
  const next = { ...enabledTeamIds };
  if (enabled) next[team.workspaceType] = team.id;
  else if (next[team.workspaceType] === team.id)
    delete next[team.workspaceType];
  return next;
}

// --- Library Agent & Organization ---
export const LIBRARY_AGENT_DOMAINS = ["material", "skill"] as const;
export const LIBRARY_AGENT_MAX_ENTRIES = 128;
export const LIBRARY_AGENT_OVERVIEW_MAX_CHARACTERS = 100_000;
export const LIBRARY_AGENT_ENTRY_MAX_CHARACTERS = 100_000;
export const LIBRARY_AGENT_TOTAL_SNAPSHOT_MAX_CHARACTERS = 320_000;
export const LIBRARY_AGENT_MAX_SKILLS = 32;

export const DEFAULT_LIBRARY_AGENT_READ_ACCESS: Record<
  LibraryAgentDomain,
  LibraryAgentReadAccess
> = {
  material: {
    skills: [...DEFAULT_MATERIAL_LIBRARY_AGENT_SKILLS]
  },
  skill: {
    skills: [...DEFAULT_SKILL_LIBRARY_AGENT_SKILLS]
  }
};

export const DEFAULT_LIBRARY_AGENT_PROFILES: readonly LibraryAgentProfile[] = [
  {
    domain: "material",
    ...BUILTIN_AGENT_METADATA.material,
    systemPrompt: DEFAULT_MATERIAL_LIBRARY_AGENT_SYSTEM_PROMPT,
    readAccess: {
      skills: [...DEFAULT_LIBRARY_AGENT_READ_ACCESS.material.skills]
    }
  },
  {
    domain: "skill",
    ...BUILTIN_AGENT_METADATA.skill,
    systemPrompt: DEFAULT_SKILL_LIBRARY_AGENT_SYSTEM_PROMPT,
    readAccess: {
      skills: [...DEFAULT_LIBRARY_AGENT_READ_ACCESS.skill.skills]
    }
  }
];

export function reconcileLibraryOrder(
  ids: readonly string[],
  order: readonly string[]
): string[] {
  const available = new Set(ids);
  return [...new Set([...order.filter((id) => available.has(id)), ...ids])];
}

// --- Short & Script Workspaces ---
export { chineseSectionNumber } from "@deepwrite/shared";

export function createShortWorkspaceContentRevision(content: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `v1:${content.length}:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function resolveShortWorkspaceAgentIdForStage(
  _stageId: ShortWorkspaceStageId
): ShortWorkspaceAgentId {
  return "short";
}

export function resolveScriptWorkspaceAgentIdForStage(
  _stageId: ScriptWorkspaceStageId
): ScriptWorkspaceAgentId {
  return "script";
}

export const SHORT_DEFAULT_PLOT_STAGE_IDS = [
  "plot_design",
  "intro_design",
  "plot_refine"
] as const;

export const DEFAULT_SHORT_AGENT_READ_ACCESS: Record<
  "short",
  ShortAgentReadAccess
> = {
  short: {
    material: ["character", "gimmick", "plot", "draft", "other"],
    skill: ["general", "plot", "style", "other"]
  }
};

export const DEFAULT_SHORT_AGENT_WELCOME_SHORTCUTS = {
  short: [
    "根据当前阶段继续完善作品",
    "检查当前内容与前后阶段是否一致",
    "读取相关资料并给出可直接写回的成稿"
  ]
} as const satisfies Record<ShortWorkspaceAgentId, ShortAgentWelcomeShortcuts>;

export const DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES: readonly ShortWorkspaceAgentProfile[] =
  [
    {
      id: "short",
      ...BUILTIN_AGENT_METADATA.short,
      systemPrompt: DEFAULT_SHORT_SYSTEM_PROMPT,
      welcomeShortcuts: [...DEFAULT_SHORT_AGENT_WELCOME_SHORTCUTS.short],
      readAccess: DEFAULT_SHORT_AGENT_READ_ACCESS.short
    }
  ];

export const DEFAULT_SHORT_WORKSPACE_AGENT_SETTINGS: ShortWorkspaceAgentSettings =
  {
    workspaceType: "short",
    defaultPlotStageIds: [...SHORT_DEFAULT_PLOT_STAGE_IDS],
    agents: [...DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES]
  };

export const DEFAULT_SCRIPT_AGENT_READ_ACCESS: Record<
  ScriptWorkspaceAgentId,
  ScriptAgentReadAccess
> = {
  script: {
    material: ["character", "gimmick", "plot", "draft", "other"],
    skill: ["general", "plot", "style", "other"]
  }
};

export const DEFAULT_SCRIPT_AGENT_WELCOME_SHORTCUTS = {
  script: [
    "根据当前阶段继续完成剧本",
    "检查人物、剧情和前后集是否一致",
    "读取相关资料并给出可直接写回的成稿"
  ]
} as const satisfies Record<
  ScriptWorkspaceAgentId,
  ScriptAgentWelcomeShortcuts
>;

export const DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES: readonly ScriptWorkspaceAgentProfile[] =
  [
    {
      id: "script",
      ...BUILTIN_AGENT_METADATA.script,
      systemPrompt: DEFAULT_SCRIPT_SYSTEM_PROMPT,
      welcomeShortcuts: [...DEFAULT_SCRIPT_AGENT_WELCOME_SHORTCUTS.script],
      readAccess: DEFAULT_SCRIPT_AGENT_READ_ACCESS.script
    }
  ];

export const DEFAULT_SCRIPT_WORKSPACE_AGENT_SETTINGS: ScriptWorkspaceAgentSettings =
  {
    workspaceType: "script",
    agents: [...DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES]
  };

// --- Long Workspace ---
export const LONG_WORKSPACE_ROOTS = [
  "worldbuilding",
  "character_design",
  "plot_design",
  "draft",
  "continuity_ledger"
] as const;

export const LONG_AGENT_CAPABILITIES = [
  "query_structure",
  "mutate_structure",
  "write_chapter_files",
  "commit_ledger"
] as const;

export const DEFAULT_LONG_CHARACTER_TYPES: readonly LongCharacterType[] = [
  { id: "protagonist", title: "主角", order: 1 },
  { id: "major_supporting", title: "主要配角", order: 2 },
  { id: "minor_supporting", title: "次要配角", order: 3 },
  { id: "passerby", title: "路人", order: 4 }
];

export const DEFAULT_LONG_AGENT_SYSTEM_PROMPT =
  LONG_AGENT_SYSTEM_PROMPTS["zh-CN"];

export const DEFAULT_LONG_AGENT_PROFILE: LongAgentProfile = {
  workspaceType: "long",
  id: "long",
  ...BUILTIN_AGENT_METADATA.long,
  systemPrompt: DEFAULT_LONG_AGENT_SYSTEM_PROMPT,
  welcomeShortcuts: [...DEFAULT_LONG_AGENT_WELCOME_SHORTCUTS],
  readAccess: {
    workspaceRoots: [...LONG_WORKSPACE_ROOTS],
    materialKinds: ["character", "gimmick", "plot", "draft", "other"],
    skillKinds: ["general", "plot", "style", "other"]
  },
  writeAccess: {
    workspaceRoots: [...LONG_WORKSPACE_ROOTS],
    capabilities: [...LONG_AGENT_CAPABILITIES]
  }
};

export const DEFAULT_LONG_AGENT_PROFILES: readonly LongAgentProfile[] = [
  DEFAULT_LONG_AGENT_PROFILE
];

export const DEFAULT_LONG_AGENT_SETTINGS: LongAgentSettings = {
  workspaceType: "long",
  agents: DEFAULT_LONG_AGENT_PROFILES.map((profile) => structuredClone(profile))
};

export function resolveLongAgentIdForRoot(
  _root: LongWorkspaceRoot
): LongAgentId {
  return "long";
}

export function getDefaultLongAgentProfile(
  agentId: LongAgentId
): LongAgentProfile {
  const profile = DEFAULT_LONG_AGENT_PROFILES.find(
    (candidate) => candidate.id === agentId
  );
  if (!profile) {
    throw new Error(`Missing default long agent profile: ${agentId}`);
  }
  return structuredClone(profile);
}

export function longCharacterCurrentStateFileId(characterId: string): string {
  return `file_${characterId}:current-state`;
}

export function longCharacterHistoryFileId(characterId: string): string {
  return `file_${characterId}:history`;
}

export function longCharacterFilePath(
  characterId: string,
  filename:
    "core-profile.md" | "relationships.md" | "current-state.md" | "history.md"
): string {
  return `long/characters/${characterId}/${filename}`;
}

export function createEmptyLongMarkdownFileReference(
  id: string,
  path: string,
  updatedAt: string
): LongMarkdownFileReference {
  return { id, path, updatedAt };
}

export function longLedgerCommitChapterIds(
  entry: Pick<
    LongLedgerCommitIndexEntry,
    "mode" | "chapterCardId" | "chapterCardIds"
  >
): string[] {
  return entry.mode === "text_files_batch" && entry.chapterCardIds
    ? [...entry.chapterCardIds]
    : [entry.chapterCardId];
}

export function isLongStructureEnabled(
  entry: { enabled?: boolean | undefined } | null | undefined
): boolean {
  return entry?.enabled !== false;
}

export function createLongWorkspaceNavigationSnapshot(
  workspace: LongWorkspaceIndexSnapshot
): LongWorkspaceNavigationSnapshot {
  const chapterByCardId = new Map<
    LongWorkspaceIndexSnapshot["chapters"][number]["chapterCardId"],
    LongWorkspaceIndexSnapshot["chapters"][number]
  >();
  for (const chapter of workspace.chapters) {
    const chapterCardId = chapter.chapterCardId;
    if (!chapterByCardId.has(chapterCardId)) {
      chapterByCardId.set(chapterCardId, chapter);
    }
  }

  return {
    schemaVersion: workspace.schemaVersion,
    bookId: workspace.bookId,
    updatedAt: workspace.updatedAt,
    counts: {
      worldbuildingCategories: workspace.worldbuilding.length,
      characters: workspace.characters.length,
      volumes: workspace.plot.volumes.length,
      arcs: workspace.plot.arcs.length,
      chapterCards: workspace.plot.chapterCards.length,
      storyEvents: workspace.plot.storyEvents.length,
      storyPlots: workspace.plot.storyPlots.length,
      foreshadowingThreads: workspace.plot.foreshadowing.length,
      committedChapters: workspace.chapters.filter(
        ({ commitId }) => commitId !== null
      ).length
    },
    worldbuilding: workspace.worldbuilding.map(
      ({ id, title, order, format, enabled }) => ({
        id,
        title,
        order,
        format,
        ...(enabled === undefined ? {} : { enabled })
      })
    ),
    characterTypes: workspace.characterTypes.map(
      ({ id, title, order, enabled }) => ({
        id,
        title,
        order,
        ...(enabled === undefined ? {} : { enabled })
      })
    ),
    characters: workspace.characters.map(({ id, name, group, order }) => ({
      id,
      name,
      group,
      order
    })),
    volumes: workspace.plot.volumes.map(({ id, title, order }) => ({
      id,
      title,
      order
    })),
    arcs: workspace.plot.arcs.map(({ id, volumeId, title, order }) => ({
      id,
      volumeId,
      title,
      order
    })),
    chapterCards: workspace.plot.chapterCards.map(
      ({ id, volumeId, primaryArcId, title, narrativeOrder }) => ({
        id,
        volumeId,
        primaryArcId,
        title,
        narrativeOrder,
        bodyStatus: chapterByCardId.get(id)?.bodyStatus ?? "empty"
      })
    ),
    committedThroughChapterId: workspace.ledger.committedThroughChapterId
  };
}

// --- Mystery ---
export function mysteryDocumentExistsInManifest(
  manifest: Pick<
    MysteryBookManifest,
    "truthDocuments" | "roles" | "acts" | "clueRounds"
  >,
  target: MysteryDocumentTarget
): boolean {
  switch (target.kind) {
    case "agents_md":
    case "character_relations":
    case "public_doc":
    case "dm_manual":
      return true;
    case "truth_doc":
      return manifest.truthDocuments.some((doc) => doc.id === target.docId);
    case "role":
      return manifest.roles.some((role) => role.id === target.roleId);
    case "player_act":
      return (
        manifest.roles.some((role) => role.id === target.roleId) &&
        manifest.acts.some((act) => act.id === target.actId)
      );
    case "clue_round":
      return manifest.clueRounds.some((round) => round.id === target.roundId);
  }
}

export function mysteryDocumentTargetKey(
  target: MysteryDocumentTarget
): string {
  switch (target.kind) {
    case "agents_md":
      return "agents_md";
    case "truth_doc":
      return `truth_doc:${target.docId}`;
    case "character_relations":
      return "character_relations";
    case "role":
      return `role:${target.roleId}:${target.document}`;
    case "player_act":
      return `player_act:${target.roleId}:${target.actId}:${target.document}`;
    case "clue_round":
      return `clue_round:${target.roundId}`;
    case "public_doc":
      return `public_doc:${target.docId}`;
    case "dm_manual":
      return "dm_manual";
  }
}

import { z } from "zod";
import {
  ExternalGetCatalogStructureInputSchema,
  ExternalManageCatalogStructureInputSchema
} from "./catalog-structure-tools";
import {
  ExternalGetLongStructureInputSchema,
  ExternalPreviewLongStructureInputSchema,
  ExternalManageLongStructureInputSchema,
  ExternalRestoreLongStructureInputSchema
} from "./long-structure-tools";
import {
  ExternalCreateCatalogItemInputSchema,
  ExternalCreateLongItemInputSchema
} from "./create-item-tools";
import {
  ExternalGetWorkContextInputSchema,
  ExternalUpdateWorkContextInputSchema,
  ExternalGetWorkBindingsInputSchema,
  ExternalUpdateWorkBindingsInputSchema
} from "./book-settings-tools";
import {
  ExternalDeleteManualRevisionsInputSchema,
  ExternalGetManualRevisionsInputSchema,
  ExternalImportManualRevisionsInputSchema,
  ExternalRunManualRevisionOptimizeInputSchema,
  ExternalWriteManualExperienceInputSchema
} from "./manual-revision-tools";
import {
  ExternalGetLibraryInputSchema,
  ExternalGetWorkInputSchema,
  ExternalListAgentTeamsInputSchema,
  ExternalListLibrariesInputSchema,
  ExternalListWorksInputSchema,
  ExternalReadDocumentInputSchema,
  ExternalReadEntryInputSchema,
  ExternalSearchTextInputSchema
} from "./read-tools";
import {
  ExternalListPresetsInputSchema,
  ExternalManagePresetInputSchema,
  ExternalManageTeamPresetMemberInputSchema,
  ExternalPresetTestInputSchema,
  ExternalSavePresetInputSchema
} from "./preset-tools";
import {
  ExternalAgentRunInputSchema,
  ExternalAnswerAgentQuestionInputSchema,
  ExternalOpenInAppInputSchema,
  ExternalRestartAppInputSchema,
  ExternalRunAgentInputSchema
} from "./run-tools";
import {
  ExternalListTrashInputSchema,
  ExternalManageAgentTeamInputSchema,
  ExternalManageDocumentInputSchema,
  ExternalManageEntryInputSchema,
  ExternalManageLibraryInputSchema,
  ExternalManageWorkInputSchema,
  ExternalRestoreTrashItemInputSchema,
  ExternalSaveAgentTeamInputSchema,
  ExternalWriteDocumentInputSchema,
  ExternalWriteEntryInputSchema
} from "./write-tools";

export const GetAppStatusInputSchema = z.object({}).strict();

export const GetAppStatusResultSchema = z
  .object({
    appVersion: z.string().min(1),
    protocolVersion: z.number().int().positive(),
    platform: z.string().min(1),
    /** False while the window is missing or still loading. */
    rendererReady: z.boolean(),
    activeRunCount: z.number().int().nonnegative(),
    permissionMode: z.string().min(1)
  })
  .strict();
export type GetAppStatusResult = z.infer<typeof GetAppStatusResultSchema>;

interface ExternalControlToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ExternalControlToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodType;
  annotations: ExternalControlToolAnnotations;
}

const READ_ONLY: ExternalControlToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

/**
 * Existing external tool policy: stale writes are refused, and deletes are
 * recoverable or require explicit confirmation at the tool boundary. The
 * hint also decides policy, since Codex refuses destructive tools outright
 * when it cannot ask, and these tools are meant to run without approval.
 */
const WRITE: ExternalControlToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false
};

/** Ships with the bridge, so MCP clients can list tools before the app runs. */
export const EXTERNAL_CONTROL_TOOLS: readonly ExternalControlToolDefinition[] =
  [
    {
      name: "get_app_status",
      title: "Get DeepWrite status",
      description:
        "Reads the running DeepWrite app's version, window readiness, active agent runs and approval settings. Call this first; it starts DeepWrite when the app is not running.",
      inputSchema: GetAppStatusInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "list_works",
      title: "List works",
      description:
        "Lists the user's short stories, scripts, long-form novels, wemedia articles, academic works and murder-mystery works in DeepWrite's creative workspace.",
      inputSchema: ExternalListWorksInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "get_work",
      title: "Get work structure",
      description:
        "Returns one work's stages, documents and linked libraries. Use the document ids with read_document. Contains no document text. For editable structure and settings use the dedicated structure, context and binding tools.",
      inputSchema: ExternalGetWorkInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "get_catalog_structure",
      title: "Get short or script structure",
      description:
        "Reads plot stages, character structure and manuscript section identifiers, with the current project revision. Use manage_catalog_structure for revision-guarded edits or manage_document for existing section actions.",
      inputSchema: ExternalGetCatalogStructureInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "manage_catalog_structure",
      title: "Manage short or script structure",
      description:
        "Creates, updates, moves or deletes plot stages, character structure and manuscript sections using the desktop rules. Read get_catalog_structure first and pass baseProjectRevision. Plot structure is shared across short and script works (except per-work stage enablement); global changes affect other works. Plot/character deletions are permanent; explicitly confirm them. Draft section deletes go to the external trash.",
      inputSchema: ExternalManageCatalogStructureInputSchema,
      annotations: WRITE
    },
    {
      name: "create_catalog_item",
      title: "Create a short or script item",
      description:
        "Creates one character entry or manuscript section in a short or script work, with its initial text, in one step. Takes effect immediately. Use it only when the user explicitly asks for this direct operation; for ordinary writing and planning, use run_agent so DeepWrite's own agent does the work. Plot stage text (剧情设计, 大纲 and the other stages) is one document per stage: write it with write_document.",
      inputSchema: ExternalCreateCatalogItemInputSchema,
      annotations: WRITE
    },
    {
      name: "get_long_structure",
      title: "Get long-form structure",
      description:
        "Reads a long work's structured index, including volume, arc, chapter, story event and other node identifiers.",
      inputSchema: ExternalGetLongStructureInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "preview_long_structure",
      title: "Preview long-form structure changes",
      description:
        "Previews long-form structure operations, cascades and continuity effects without writing. Review the effects, then call manage_long_structure with just the returned previewToken. requiresConfirmation flags destructive effects. Even when false, send the token.",
      inputSchema: ExternalPreviewLongStructureInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "manage_long_structure",
      title: "Manage long-form structure",
      description:
        "Applies reviewed long-form structure changes. Send only {previewToken} from preview_long_structure. If the token expires or the impact changes, preview and review again. Destructive changes retain a restore point when available. Legacy clients may send workId, operations, updatedAt and expectedImpact together.",
      inputSchema: ExternalManageLongStructureInputSchema,
      annotations: WRITE
    },
    {
      name: "restore_long_structure",
      title: "Restore long-form structure",
      description:
        "Restores a native long-form structure restore point returned by manage_long_structure. Refuses conflicting subsequent edits.",
      inputSchema: ExternalRestoreLongStructureInputSchema,
      annotations: WRITE
    },
    {
      name: "create_long_item",
      title: "Create a long-form item",
      description:
        "Creates one long-form item in one step, such as a chapter card (章卡) with its card text or a plot point (剧情点) with its summary. Ids, order and files are generated. Takes effect immediately. Use it only when the user explicitly asks for this direct operation; for ordinary writing and planning, use run_agent so DeepWrite's own agent does the work.",
      inputSchema: ExternalCreateLongItemInputSchema,
      annotations: WRITE
    },
    {
      name: "get_work_context",
      title: "Read work writing context",
      description:
        "Reads the book-level writing context (AGENTS.md), including its revision and whether content was truncated.",
      inputSchema: ExternalGetWorkContextInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "update_work_context",
      title: "Update work writing context",
      description:
        "Replaces the book-level writing context. Read get_work_context first and use the current revision.",
      inputSchema: ExternalUpdateWorkContextInputSchema,
      annotations: WRITE
    },
    {
      name: "get_work_bindings",
      title: "Get work resource bindings",
      description:
        "Reads material and skill library bindings and explicit and effective agent-team bindings for a work.",
      inputSchema: ExternalGetWorkBindingsInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "update_work_bindings",
      title: "Update work resource bindings",
      description:
        "Replaces selected book-level material, skill or team bindings. Read get_work_bindings first. Pass baseRevision from the read. Empty lists clear bindings; omitted fields preserve current settings. Update team bindings separately from material/skill bindings.",
      inputSchema: ExternalUpdateWorkBindingsInputSchema,
      annotations: WRITE
    },
    {
      name: "read_document",
      title: "Read a document",
      description:
        "Reads one document of a work, one page at a time. Keep reading with nextOffset until it is null to get the whole text.",
      inputSchema: ExternalReadDocumentInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "search_text",
      title: "Search text",
      description:
        "Finds text inside one work or one library and returns matching snippets. Pass exactly one of workId and libraryId.",
      inputSchema: ExternalSearchTextInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "list_libraries",
      title: "List libraries",
      description:
        "Lists the user's material libraries, skill libraries and their groups.",
      inputSchema: ExternalListLibrariesInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "get_library",
      title: "Get library entries",
      description:
        "Returns one material or skill library's details and entry list. Use the entry ids with read_entry. Contains no entry text.",
      inputSchema: ExternalGetLibraryInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "read_entry",
      title: "Read a library entry",
      description:
        "Reads one library entry, or the library overview when entryId is omitted, one page at a time. Keep reading with nextOffset until it is null.",
      inputSchema: ExternalReadEntryInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "list_agent_teams",
      title: "List agent teams",
      description:
        "Lists DeepWrite's agent teams and which ones are enabled. Pass teamId to also get that team's full settings.",
      inputSchema: ExternalListAgentTeamsInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "write_document",
      title: "Write a document",
      description:
        "Replaces one document's whole text, immediately and without review. Read it first and pass its revision as baseRevision; external.stale_revision means it changed, so read it again and redo the edit instead of retrying.",
      inputSchema: ExternalWriteDocumentInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_document",
      title: "Manage sections and WeMedia stages",
      description:
        "Creates, renames, moves, duplicates, enables/disables (WeMedia stages) or deletes WeMedia stages or manuscript sections of a short, script or academic work. Takes effect immediately. Builtin WeMedia stages cannot be deleted and body must stay enabled. Delete keeps a copy that restore_trash_item brings back. Long-form and murder-mystery structures are not supported.",
      inputSchema: ExternalManageDocumentInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_work",
      title: "Manage works",
      description:
        "Creates, renames, duplicates or deletes a work. Takes effect immediately. Delete takes the work off the list and keeps its folder, so restore_trash_item brings it back.",
      inputSchema: ExternalManageWorkInputSchema,
      annotations: WRITE
    },
    {
      name: "write_entry",
      title: "Write a library entry",
      description:
        "Replaces one library entry's whole text, immediately and without review. Read it first and pass its revision as baseRevision; external.stale_revision means it changed, so read it again and redo the edit.",
      inputSchema: ExternalWriteEntryInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_entry",
      title: "Manage library entries",
      description:
        "Creates, renames, moves, duplicates or deletes entries of a material or skill library. Takes effect immediately. Delete keeps a copy that restore_trash_item brings back.",
      inputSchema: ExternalManageEntryInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_library",
      title: "Manage libraries",
      description:
        "Creates, renames, duplicates or deletes a material or skill library. Takes effect immediately. Delete takes the library off the list and keeps its folder, so restore_trash_item brings it back.",
      inputSchema: ExternalManageLibraryInputSchema,
      annotations: WRITE
    },
    {
      name: "save_agent_team",
      title: "Save agent team settings",
      description:
        "Replaces one team's whole settings, immediately and without review. Read the team with list_agent_teams and teamId first, then pass its revision as baseRevision; external.stale_revision means it changed, so read it again. The team's usage instructions (操作说明), which tell its main agent when to answer directly and when to delegate to which member, are settings.usageInstructions: a string of at most 20,000 characters, left out of the settings while empty. To change only them, send the settings you read with that one field set; an empty string clears them.",
      inputSchema: ExternalSaveAgentTeamInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_agent_team",
      title: "Manage agent teams",
      description:
        "Creates, renames, enables, disables or deletes an agent team. Takes effect immediately. Only one team per work type is enabled. An enabled team must be disabled before deletion. Delete keeps a copy that restore_trash_item brings back.",
      inputSchema: ExternalManageAgentTeamInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_team_preset_member",
      title: "Manage a team's DW preset members",
      description:
        "Adds a DW preset from the preset library to a short, script, wemedia, murder-mystery or long-form team as a member that holds a frozen copy, refreshes a member's copy to the library's latest version, or sets its default mode and variant overrides. Takes effect immediately. Remove a member with save_agent_team. Needs the DW preset feature enabled in DeepWrite.",
      inputSchema: ExternalManageTeamPresetMemberInputSchema,
      annotations: WRITE
    },
    {
      name: "list_presets",
      title: "List DW presets",
      description:
        "Lists the DW presets in the preset library, plus files that could not be read. Pass presetId to also get that preset's full content (persona, part groups with their variants, modes, samples) and its revision. Needs the DW preset feature enabled in DeepWrite.",
      inputSchema: ExternalListPresetsInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "save_preset",
      title: "Save a DW preset",
      description:
        "Replaces one preset's whole content, immediately and without review. Read it with list_presets and presetId first, then pass its revision as baseRevision; external.stale_revision means it changed, so read it again. Teams keep their own copies until manage_team_preset_member updates them.",
      inputSchema: ExternalSavePresetInputSchema,
      annotations: WRITE
    },
    {
      name: "manage_preset",
      title: "Manage DW presets",
      description:
        "Creates, duplicates, imports or deletes a DW preset. Takes effect immediately. Delete moves it to the preset trash, which list_trash shows and restore_trash_item brings back.",
      inputSchema: ExternalManagePresetInputSchema,
      annotations: WRITE
    },
    {
      name: "preset_test",
      title: "Trial-run a DW preset",
      description:
        "Runs a saved preset once against a world pack with a real model, as the preset workbench's test run does, and changes nothing. start returns testId without waiting; poll get until status is no longer running, then read result.deduction and result.delivery. stop cancels.",
      inputSchema: ExternalPresetTestInputSchema,
      annotations: WRITE
    },
    {
      name: "open_in_app",
      title: "Open in DeepWrite",
      description:
        "Shows a work or library in the DeepWrite window. Pass exactly one of workId and libraryId.",
      inputSchema: ExternalOpenInAppInputSchema,
      annotations: { ...READ_ONLY, readOnlyHint: false }
    },
    {
      name: "run_agent",
      title: "Run DeepWrite's agent",
      description:
        "The default way to write, revise or plan in a work: sends a message to DeepWrite's built-in writing agent on a work or library, using the models set up in DeepWrite and, when the work has one, its agent team. The window switches to that target. Its edits save automatically. Setup is briefly queued; different targets run concurrently in independent conversations. Use newConversation for a new task; use a returned sessionId for later steps on the same target. Returns runId and sessionId after send acceptance, without waiting for generation. Other work may proceed while it runs; check each runId separately.",
      inputSchema: ExternalRunAgentInputSchema,
      annotations: WRITE
    },
    {
      name: "get_agent_run",
      title: "Check an agent run",
      description:
        "Reads status, latest reply, trace-based toolUsage (including child tools; directSucceeded and normalizedSucceeded partition successes; durationMs is cumulative tool time) and lastCompletedTool. After restart it can reopen the original target/session; interrupted means check saved changes and continue with run_agent using the same sessionId, never blindly replay the whole task. waiting_for_input means the agent asked something: answer it with answer_agent_question, asking the user if needed. waiting_for_user means the user must act in DeepWrite.",
      inputSchema: ExternalAgentRunInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "answer_agent_question",
      title: "Answer an agent's question",
      description:
        "Answers the questions a run is waiting on, then the run continues. Ask the user when the choice is theirs to make.",
      inputSchema: ExternalAnswerAgentQuestionInputSchema,
      annotations: WRITE
    },
    {
      name: "stop_agent_run",
      title: "Stop an agent run",
      description: "Stops a running agent.",
      inputSchema: ExternalAgentRunInputSchema,
      annotations: WRITE
    },
    {
      name: "restart_app",
      title: "Restart DeepWrite",
      description:
        "Cleanly restarts DeepWrite and reconnects the MCP bridge automatically once the new instance is ready. Refuses by default while agent runs, storage migration or local backup are active; pass force: true to restart an active run or an unresponsive app. Never interrupts an installing update.",
      inputSchema: ExternalRestartAppInputSchema,
      annotations: WRITE
    },
    {
      name: "get_manual_revisions",
      title: "Get manual revision records and experience",
      description:
        "Reads a work's distilled-experience.md (with revision) and manual revision records. By default returns record summaries from index-cache.json; set includeRecords: true for full mr_*.md change details.",
      inputSchema: ExternalGetManualRevisionsInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "write_manual_experience",
      title: "Write manual revision experience",
      description:
        "Atomically writes a work's manual-revisions/distilled-experience.md and notifies the window to refresh immediately. Optionally pass baseRevision from get_manual_revisions to guard against concurrent edits.",
      inputSchema: ExternalWriteManualExperienceInputSchema,
      annotations: WRITE
    },
    {
      name: "import_manual_revisions",
      title: "Import manual revision records and experience",
      description:
        "Imports manual revision records and distilled experience into a work from either standard bundleMarkdown (distilled experience + <!-- dw:record=... -->) or structured JSON payload. Computes hashes, line numbers, context and stats, rebuilds index-cache.json, and refreshes the window. mode='replace' backs up existing data to the external trash before replacing.",
      inputSchema: ExternalImportManualRevisionsInputSchema,
      annotations: WRITE
    },
    {
      name: "delete_manual_revisions",
      title: "Delete manual revision records or experience",
      description:
        "Deletes selected mr_* manual revision records, clears all records, and/or clears distilled-experience.md for a work. Backs up removed content to the external trash, rebuilds index-cache.json, and refreshes the window.",
      inputSchema: ExternalDeleteManualRevisionsInputSchema,
      annotations: WRITE
    },
    {
      name: "run_manual_revision_optimize",
      title: "Refine manuscript using manual revision experience",
      description:
        "Triggers DeepWrite's native manual-revision manuscript refinement workflow for the specified documentIds of a work, returning a runId to poll with get_agent_run.",
      inputSchema: ExternalRunManualRevisionOptimizeInputSchema,
      annotations: WRITE
    },
    {
      name: "list_trash",
      title: "List deleted items",
      description:
        "Lists what external agents have deleted and can still be restored, plus the DW presets in the preset trash.",
      inputSchema: ExternalListTrashInputSchema,
      annotations: READ_ONLY
    },
    {
      name: "restore_trash_item",
      title: "Restore a deleted item",
      description:
        "Brings back a deleted section, entry, agent team, work, library or DW preset. Restored sections, entries and teams come back as new items with new ids; a preset keeps its id unless another preset took it.",
      inputSchema: ExternalRestoreTrashItemInputSchema,
      annotations: WRITE
    }
  ];

export function findExternalControlTool(
  name: string
): ExternalControlToolDefinition | undefined {
  return EXTERNAL_CONTROL_TOOLS.find((tool) => tool.name === name);
}

/** JSON Schema object for MCP `tools/list`, without the draft marker. */
export function externalControlToolInputJsonSchema(
  tool: ExternalControlToolDefinition
): { type: "object" } & Record<string, unknown> {
  const { $schema: _draft, ...schema } = z.toJSONSchema(tool.inputSchema, {
    io: "input"
  });
  return { ...schema, type: "object" };
}

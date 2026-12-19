import { virtualDirectoryTools } from "../external-control/virtual-directory-scope";
import cli from "./cli/dw.py?raw";
import { json, type Book, type ProjectionFile } from "./projection";
const libraryWorkflow = `Manage material and skill libraries through dw.py as described in TOOLS.md. Use library bind or library unbind to change this book's bindings. Use library create-entry or library write-entry for content. Mapped resource files are read-only. For requested deletions, use library delete-entry for one item or library delete for an entire bound library. Deletion affects all linked books. Keep the returned trashId. Use preset save to add or edit parts and modes in existing DW presets. Saving a preset automatically refreshes every matching member of this book's active writable teams, including the default team when no teams are bound. Shared teams change for all books using them. Check result.teamSync before continuing. Use team save to add or edit members of this book's active teams. Keep existing IDs, members and links. New teams or presets, deletions and unlinking require the DeepWrite client.`;
const writingWorkflow = `Write directly in this book by default. Use the mapped files in book/_meta.json. Disabled stages are not mapped. For a requested new plot stage or long-form plot item, use dw.py create-item as described in TOOLS.md before writing or delegating. Never invent file paths. Only start DeepWrite's built-in writing agent if the user explicitly requests it. Follow TOOLS.md to run it, monitor the run ID, review the reply and saved manuscript, and stop it if needed. Never edit the manuscript in parallel with a running task.`;
const guide = `# DeepWrite CLI
python3 tools/dw.py status | info | tools
search QUERY [--scope book|active|all-libs]
create-item --kind section --title TITLE [--content-file FILE]
create-item --kind plot_stage --title TITLE [--description TEXT] [--content-file FILE]
create-item --kind volume --title TITLE [--content-file FILE]
create-item --kind arc --title TITLE --volume-id ID [--content-file FILE]
create-item --kind story_plot --title TITLE --arc-id ID [--content-file FILE]
create-item --kind chapter --title TITLE --volume-id ID
manage-doc --action rename|move|delete --document-id ID [--title TITLE]
long-structure preview|apply|restore --json '{...}'
bindings list
preset list
preset get --preset-id ID
preset save --preset-id ID --base-revision REV --preset-file FILE
team list
team get --team-id ID
team save --team-id ID --base-revision REV --settings-file FILE
team add-preset --team-id ID --preset-id ID [--parent-agent-id PARENT]
team update-preset --team-id ID --member-id MEMBER
team configure-preset --team-id ID --member-id MEMBER --default-mode MODE
library create --domain material|skill --title TITLE [--kind KIND]
library list
library get --library-id ID
library bind|unbind|duplicate --library-id ID
library update --library-id ID [--title TITLE] [--overview TEXT] [--custom-tag TAG] [--kind KIND]
library create-entry --library-id ID --title TITLE --content-file FILE [--stage-id STAGE]
library read-entry --library-id ID --entry-id ENTRY
library write-entry --library-id ID --entry-id ENTRY --base-revision REV --content-file FILE
library rename-entry --library-id ID --entry-id ENTRY --title TITLE
library duplicate-entry --library-id ID --entry-id ENTRY
library delete-entry --library-id ID --entry-id ENTRY
library delete --library-id ID
library move-entry --library-id ID --entry-id ENTRY --target-library-id ID [--stage-id STAGE] [--before-entry-id ENTRY]
run-agent --prompt TEXT [--mode normal|team] [--new-conversation | --session-id ID] [--wait]
agent status|wait|stop RUN_ID
trash list | restore ID
call TOOL --json '{...}'

## Existing DW presets and teams
Check bindings list and use team list for this book’s active teams. Built-in teams are read-only. DW preset operations require DW presets to be enabled. These settings can be shared across books.
For preset get, edit a copy of result.preset.content and save the complete JSON with result.preset.revision. Add or edit persona text, groups, variants, modes and samples. Keep existing IDs and items. For team get, edit result.team.settings and save the complete JSON with result.team.revision. Add ordinary members under teams[].subagents with a unique id, name, description, systemPrompt and enabled. Keep every existing member under its original parent. Use temporary files outside managed paths. After saving, check syncFlushed and read back with get. On a stale revision, re-read and reconcile.
Use team add-preset to add an existing preset to an active team. After preset save, check result.teamSync.status, teamIds and updatedMembers. On synced, no manual update is needed. Other teams keep their copies. Re-read changed teams before editing them. On failed, the preset was saved. Check team get and use team update-preset only for stale members. Do not repeat the save. Use team configure-preset to change its default mode. Never replace a preset copy through team save.

## Material and skill libraries
${libraryWorkflow}
Check library/_catalog.json and active/_bindings.json first. Binding adds to this book without replacing its other libraries or teams. Use the libraryId returned by create or bind. Material kinds are character, gimmick, plot, draft and other (default). Skill kinds are general (default), plot, style and other.
Create and duplicate automatically bind the new library. Bind before editing. Duplicate built-in libraries before customizing them. Shared library changes affect every book that uses the library. Move only between bound libraries of the same domain.
Use library get to find entry IDs. Read the entire entry before editing (follow nextOffset via call read_entry --json for more pages). Use its revision as --base-revision and supply the full text with --content-file or --content. If stale, read again and reconcile.
Unbinding only removes this book's link and active copies, including native skills. Verify active/_bindings.json. The original library and its entries remain available. Use unbind when the author wants to stop using a library in this book.
Verify the library and entry IDs before deleting. A deleted entry goes to trash for 30 days. Deleting a library removes it from DeepWrite for all books and preserves its original folder for recovery. Use trash list and trash restore ID in the originating book. Restore the library first, check its binding, and bind again if necessary before restoring entries. A restored entry gets a new ID.
After syncFlushed is true, inspect the returned virtualPath. Bound skills also appear in .agents/skills/. If sync fails, check bindings and entries before retrying. If a library was created but binding failed, bind its ID instead of creating another library.

## Creating plot items
Run python3 tools/dw.py create-item from this book's folder. Use virtualPath after syncFlushed is true. If sync fails, check the book and sync again before retrying creation.

- Short fiction and scripts: check "call get_catalog_structure" first. Use plot_stage for a new stage. Its name and description are shared with other short stories and scripts, but it is enabled and mapped under book/stages/ only in this book. Do not put manuscript text in the shared description. For an existing disabled stage, enable it only if requested instead of creating a duplicate.
- Long fiction: use book/plot/structure.json for volumes, plot points (arcs), story plots and parent IDs. Create a volume, then an arc using the volume's result.id, then a story_plot using the arc's result.id. Reuse existing parents when appropriate. Volume and arc summaries appear in the read-only structure index. Edit their metadata through long-structure preview/apply. Story plots have writable Markdown under book/plot/story-plots/.

## Writing with DeepWrite
${writingWorkflow}

Run these commands from this book's folder. The desktop window opens this book.
1. Check "python3 tools/dw.py status" first. If activeRunOnThisBook is true, avoid duplicate work.
2. For a new task use "python3 tools/dw.py run-agent --new-conversation --prompt TEXT". The agent uses this book's available team and approval settings. Save result.runId and result.sessionId.
3. Check "python3 tools/dw.py agent status RUN_ID" for status, latest reply, changes, toolUsage and lastCompletedTool. Use "agent wait RUN_ID" or start with --wait to wait for a result or a request for user input.
4. For waiting_for_input or waiting_for_user, relay the question or approval request to the user in DeepWrite. Resume monitoring the same run after they act.
5. To cancel, use "python3 tools/dw.py agent stop RUN_ID" and check the final status. Stopping keeps changes already saved.
6. On completed, compare reply and changes against the actual text in book/ or read_document. On failed, interrupted or stopped, check error and any saved work before deciding what remains. Never replay a task blindly. Continue an authorized task with "run-agent --session-id ID --prompt TEXT".

## Scope
Edit this book's documents, structure and writing context. Use the library commands above for materials and skills. Only edit content inside existing presets and active teams. Renaming, reordering or deleting shared plot stages requires DeepWrite.
Trash covers this book’s sections and library items deleted through this book’s directory.
`;
export function templates(
  book: Book,
  assets: ProjectionFile[],
  rootId: string
) {
  const identity = { ...book, rootId, protocolVersion: 1 };
  let manual = `# ${book.title} (${book.bookType}, ${book.bookId})
Read book/CONTEXT.md for the writing goal, then book/_meta.json for manuscript paths.
Use active/_bindings.json, active/skills/, .agents/skills/, active/materials/_index.md, active/presets/ and active/teams/.
Use the current bindings in active/_bindings.json. See library/_catalog.json for other resources.
${libraryWorkflow}
${writingWorkflow}
Edit existing manuscript Markdown in place. Use TOOLS.md to add, move or rename. Deleted manuscript sections go to trash. Check .deepwrite/notices.jsonl for conflicts.
`;
  for (const file of assets) {
    if (!/^(?:active|\.agents)\//u.test(file.path)) continue;
    const line = "- " + file.path + "\n";
    if (Buffer.byteLength(manual + line) > 6144) break;
    manual += line;
  }
  return Object.entries({
    "AGENTS.md": manual,
    "GEMINI.md": manual,
    "README.md":
      "Mount only this folder. Read GEMINI.md or AGENTS.md. Run python3 tools/dw.py status before editing.\n",
    "TOOLS.md": guide,
    ".agents/skills/deepwrite-bridge/SKILL.md": `---
name: deepwrite-bridge
description: Write a mapped DeepWrite book and monitor requested writing tasks
---
Read AGENTS.md and TOOLS.md before writing. Check python3 tools/dw.py status.
${writingWorkflow}
Use python3 tools/dw.py for structural edits.
${libraryWorkflow}
`,
    "tools/dw.py": cli,
    "tools/dw": '#!/bin/sh\nexec python3 "$(dirname "$0")/dw.py" "$@"\n',
    "tools/dw.cmd": '@echo off\r\npython "%~dp0dw.py" %*\r\n',
    "tools/.book-context.json": json({
      ...identity,
      tools: virtualDirectoryTools
    }),
    ".deepwrite/marker.json": json(identity)
  }).map(([path, text]) => ({ path, text }));
}

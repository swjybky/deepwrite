import { virtualDirectoryTools } from "../external-control/virtual-directory-scope";
import cli from "./cli/dw.py?raw";
import { json, type Book, type ProjectionFile } from "./projection";
export const writingWorkflow = `Write directly in this book by default. Use only the stages listed in book/_meta.json. Disabled stages are not mapped. Never recreate missing stage files. Only start DeepWrite's built-in writing agent if the user explicitly requests it. Follow TOOLS.md to run it, monitor the run ID, review the reply and saved manuscript, and stop it if needed. Never edit the manuscript in parallel with a running task.`;
const guide = `# DeepWrite CLI
python3 tools/dw.py status | info | tools
search QUERY [--scope book|active|all-libs]
create-item --kind section --title TITLE [--content-file FILE]
create-item --kind chapter --title TITLE --volume-id ID
manage-doc --action rename|move|delete --document-id ID [--title TITLE]
long-structure preview|apply|restore --json '{...}'
bindings list
preset list
run-agent --prompt TEXT [--mode normal|team] [--new-conversation | --session-id ID] [--wait]
agent status|wait|stop RUN_ID
trash list | restore ID
call TOOL --json '{...}'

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
Only this book's documents, structure and writing context are writable.
Bindings and shared resources are read-only. Use bindings list to inspect assignments.
Manage bindings, shared resources and global plot stages in DeepWrite.
Trash only covers this book's sections.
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
Use only the bindings selected by the user in DeepWrite. Bindings, active/, .agents/skills/ and library/ are read-only. See library/_catalog.json for other resources.
${writingWorkflow}
Edit existing manuscript Markdown in place. Use TOOLS.md to add, move or rename. Deletions go to trash. Check .deepwrite/notices.jsonl for conflicts.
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
Use python3 tools/dw.py for structural edits. Bindings and shared resources are read-only.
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

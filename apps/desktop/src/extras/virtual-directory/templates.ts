import { EXTERNAL_CONTROL_TOOLS } from "@deepwrite/contracts/external-control";
import cli from "./cli/dw.py?raw";
import { json, type Book, type ProjectionFile } from "./projection";
const guide = `# DeepWrite CLI
python3 tools/dw.py status | info | tools
search QUERY [--scope book|active|all-libs]
create-item --kind section --title TITLE [--content-file FILE]
create-item --kind chapter --title TITLE --volume-id ID
manage-doc --action rename|move|delete --document-id ID [--title TITLE]
long-structure preview|apply|restore --json '{...}'
bindings list | bind-skill ID | unbind-skill ID | bind-material ID | unbind-material ID | set-team ID
library create-entry --lib ID --title TITLE --content-file FILE
preset list | save --preset-id ID --base-revision REV --content-file FILE | test --json '{...}'
run-agent --prompt TEXT [--wait]
trash list | restore ID
call TOOL --json '{...}'
`;
export function templates(
  book: Book,
  assets: ProjectionFile[],
  rootId: string
) {
  const tools = EXTERNAL_CONTROL_TOOLS.map((t) => t.name).filter(
    (n) => !["restart_app", "manage_work"].includes(n)
  );
  const identity = { ...book, rootId, protocolVersion: 1 };
  let manual = `# ${book.title} (${book.bookType}, ${book.bookId})
Read book/CONTEXT.md for the writing goal, then book/_meta.json for manuscript paths.
Use active/_bindings.json, active/skills/, .agents/skills/, active/materials/_index.md, active/presets/ and active/teams/.
Other resources: library/_catalog.json. Bind with python3 tools/dw.py bindings.
Edit existing manuscript Markdown in place. Use TOOLS.md to add, move or rename. Deletions go to trash. Shared asset edits affect other books. Check .deepwrite/notices.jsonl for conflicts.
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
    ".agents/skills/deepwrite-bridge/SKILL.md":
      "---\nname: deepwrite-bridge\ndescription: Edit a mapped DeepWrite book\n---\nRead AGENTS.md and GEMINI.md first. Use python3 tools/dw.py for structural edits. See TOOLS.md.\n",
    "tools/dw.py": cli,
    "tools/dw": '#!/bin/sh\nexec python3 "$(dirname "$0")/dw.py" "$@"\n',
    "tools/dw.cmd": '@echo off\r\npython "%~dp0dw.py" %*\r\n',
    "tools/.book-context.json": json({ ...identity, tools }),
    ".deepwrite/marker.json": json(identity)
  }).map(([path, text]) => ({ path, text }));
}

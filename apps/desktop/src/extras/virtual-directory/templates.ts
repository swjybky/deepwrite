import { virtualDirectoryTools } from "../external-control/virtual-directory-scope";
import cli from "./cli/dw.py?raw";
import { json, type Book, type ProjectionFile } from "./projection";
const guide = `# DeepWrite CLI
python3 tools/dw.py status | info | tools
search QUERY [--scope book|active|all-libs]
create-item --kind section --title TITLE [--content-file FILE]
create-item --kind chapter --title TITLE --volume-id ID
manage-doc --action rename|move|delete --document-id ID [--title TITLE]
long-structure preview|apply|restore --json '{...}'
bindings list
preset list
trash list | restore ID
call TOOL --json '{...}'

Only this book's documents, structure and writing context are writable.
Use bindings list to inspect assignments. Manage bindings, shared resources
and global plot stages in DeepWrite. Trash only covers this book's sections.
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
    ".agents/skills/deepwrite-bridge/SKILL.md":
      "---\nname: deepwrite-bridge\ndescription: Edit a mapped DeepWrite book\n---\nRead AGENTS.md and GEMINI.md first. Use python3 tools/dw.py for structural edits. See TOOLS.md.\n",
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

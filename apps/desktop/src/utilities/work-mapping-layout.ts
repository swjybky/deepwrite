import { lstat, mkdir, readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type {
  AntigravityMappingChange,
  LocalAgentRuntime
} from "@deepwrite/contracts";
import { writeFileAtomic } from "@deepwrite/shared/node";
import { memberDisplayName } from "./local-agent-members";
import { sanitizeFolderName } from "../extras/virtual-directory/path-guard";

/**
 * Each local agent loads its rules, skills and subagents from its own folder
 * inside the book's folder. Antigravity also reads `.agents`, but so do Codex
 * and Pi, so `.agent` is the only Antigravity name the others leave alone.
 */
export const AGENT_DIRECTORIES = {
  antigravity: ".agent",
  "claude-code": ".claude",
  codex: ".codex",
  pi: ".pi"
} as const;
export type MappedAgent = keyof typeof AGENT_DIRECTORIES;

export const MATERIAL_DIRECTORY = "素材";
export const MATERIAL_INDEX_PATH = `${MATERIAL_DIRECTORY}/INDEX.md`;
/** Changed copies that no agent should load any more, kept until settled. */
const PENDING_DIRECTORY = ".deepwrite/pending";

// Keep titles readable instead of dropping the characters that Windows, glob
// checks or frontmatter cannot take.
const wide: Record<string, string> = {
  "<": "＜",
  ">": "＞",
  ":": "：",
  '"': "＂",
  "/": "／",
  "\\": "＼",
  "|": "｜",
  "?": "？",
  "*": "＊",
  "[": "［",
  "]": "］",
  "{": "｛",
  "}": "｝",
  "`": "＇"
};

export function mappedName(title: string, limit = 48) {
  return sanitizeFolderName(
    title
      .replace(/\s+/gu, " ")
      .replace(/[<>:"/\\|?*[\]{}`]/gu, (character) => wide[character]!)
      .replace(/^[. ]+/u, ""),
    limit
  );
}

const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

function numbered(name: string, taken: ReadonlySet<string>) {
  for (let count = 2; ; count += 1) {
    const candidate = `${name}（${count}）`;
    if (!taken.has(nameKey(candidate))) return candidate;
  }
}

/** Same-named entries are told apart by their library, then by a number. */
export function mappedNames(
  entries: readonly { title: string; library?: string }[],
  reserved: readonly string[] = []
): string[] {
  const names = entries.map(({ title }) => mappedName(title));
  const counts = new Map<string, number>();
  for (const name of names)
    counts.set(nameKey(name), (counts.get(nameKey(name)) ?? 0) + 1);
  const taken = new Set([
    ...reserved.map(nameKey),
    ...[...counts].filter(([, count]) => count === 1).map(([key]) => key)
  ]);
  return names.map((name, index) => {
    const unique = counts.get(nameKey(name)) === 1;
    if (unique && !reserved.some((item) => nameKey(item) === nameKey(name)))
      return name;
    const { title, library } = entries[index]!;
    const wanted = library
      ? `${mappedName(title, 40)}（${mappedName(library, 16)}）`
      : name;
    const result = taken.has(nameKey(wanted))
      ? numbered(wanted, taken)
      : wanted;
    taken.add(nameKey(result));
    return result;
  });
}

/** The same file names in the core process and in the agent process. */
export const memberFileNames = (
  members: readonly LocalAgentRuntime["members"][number][]
) =>
  mappedNames(members.map((member) => ({ title: memberDisplayName(member) })));

/** The agent whose folder holds this path, or undefined for shared files. */
export function mappedPathAgent(path: string): MappedAgent | undefined {
  const top = path.startsWith(`${PENDING_DIRECTORY}/`)
    ? `.${path.split("/")[2]}`
    : path.split("/")[0];
  return (Object.keys(AGENT_DIRECTORIES) as MappedAgent[]).find(
    (agent) => AGENT_DIRECTORIES[agent] === top
  );
}

/** Where a copy came from. Undefined for the current shared material folder. */
export function mappedCopySource(
  path: string
): AntigravityMappingChange["source"] {
  const agent = mappedPathAgent(path);
  if (agent) return agent;
  const local = path.replace(`${PENDING_DIRECTORY}/`, "");
  return local.startsWith(`${MATERIAL_DIRECTORY}/`) ? undefined : "legacy";
}

export function pendingPath(path: string, taken: ReadonlySet<string>) {
  if (path.startsWith(`${PENDING_DIRECTORY}/`)) return path;
  const parts = path.replace(/^\./u, "").split("/");
  const slot = parts.length - 2;
  const folder = parts[slot]!;
  for (let count = 1; ; count += 1) {
    parts[slot] = count === 1 ? folder : `${folder}（${count}）`;
    const candidate = `${PENDING_DIRECTORY}/${parts.join("/")}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const copyPaths = {
  // `materials/` and `.agents/` belong to books mapped before each agent had
  // its own folder. Their unsettled changes can still be saved back.
  material:
    /^(?:\.deepwrite\/pending\/)?(?:素材|materials)\/[^/]+\/[^/]+\.md$/u,
  skill:
    /^(?:\.deepwrite\/pending\/(?:agents?|claude|codex|pi)|\.(?:agents?|claude|codex|pi))\/skills\/[^/]+\/SKILL\.md$/u
};
export function isMappedCopyPath(kind: "material" | "skill", path: string) {
  return copyPaths[kind].test(path);
}

export const agentSkillPath = (agent: MappedAgent, name: string) =>
  `${AGENT_DIRECTORIES[agent]}/skills/${name}/SKILL.md`;

/** Names of the skills an agent can load natively for this run. */
export function mappedSkillNames(
  agent: MappedAgent,
  paths: readonly string[]
): string[] {
  const prefix = `${AGENT_DIRECTORIES[agent]}/skills/`;
  return paths.flatMap((path) =>
    path.startsWith(prefix) ? [path.slice(prefix.length).split("/")[0]!] : []
  );
}

/** The part of the instructions that `rules` does not already contain. */
export function mappedRole(instructions: string, rules: string) {
  return instructions.endsWith(rules)
    ? instructions
        .slice(0, -rules.length)
        .replace(/\n## [^\n]*\n$/u, "")
        .trim()
    : instructions;
}

async function folderWorkId(folder: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(
      await readFile(join(folder, ".deepwrite", "manifest.json"), "utf8")
    ) as { workId?: unknown } | null;
    return typeof manifest?.workId === "string" ? manifest.workId : undefined;
  } catch {
    return undefined;
  }
}

async function bookFolders(works: string) {
  try {
    return (await readdir(works, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Books are matched by the ID in their manifest, never by their folder name. */
export async function findBookFolder(
  works: string,
  workId: string,
  title?: string
): Promise<string | undefined> {
  const likely = title === undefined ? undefined : mappedName(title);
  if (likely && (await folderWorkId(join(works, likely))) === workId)
    return likely;
  for (const name of await bookFolders(works))
    if ((await folderWorkId(join(works, name))) === workId) return name;
  return undefined;
}

let claims: Promise<unknown> = Promise.resolve();
/** Two books can share a title, so only one folder is chosen at a time. */
export function claimBookFolder(
  works: string,
  workId: string,
  title: string
): Promise<string> {
  const claim = claims.then(async () => {
    const wanted = mappedName(title);
    const current = await findBookFolder(works, workId, title);
    if (
      current &&
      (current === wanted ||
        (current.startsWith(`${wanted}（`) &&
          /^（\d+）$/u.test(current.slice(wanted.length))))
    )
      return current;
    const taken = new Set<string>();
    for (const name of await readdir(works))
      if (name !== current) taken.add(nameKey(name));
    const target = taken.has(nameKey(wanted))
      ? numbered(wanted, taken)
      : wanted;
    if (current) {
      try {
        await rename(join(works, current), join(works, target));
        return target;
      } catch (error) {
        // An open file or window can block a rename. The next run tries again.
        if (
          !["EACCES", "EBUSY", "EPERM"].includes(
            (error as NodeJS.ErrnoException).code ?? ""
          )
        )
          throw error;
        return current;
      }
    }
    const folder = join(works, target);
    await mkdir(join(folder, ".deepwrite"), { recursive: true, mode: 0o700 });
    if (!(await lstat(folder)).isDirectory())
      throw new Error("Invalid Antigravity directory.");
    await writeFileAtomic(
      join(folder, ".deepwrite", "manifest.json"),
      `${JSON.stringify({ version: 1, workId, files: [] }, null, 2)}\n`
    );
    return target;
  });
  claims = claim.catch(() => undefined);
  return claim;
}

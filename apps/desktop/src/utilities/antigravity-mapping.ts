import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  sha256Hex,
  writeFileAtomic,
  writeJsonAtomic
} from "@deepwrite/shared/node";
import {
  AntigravityMappingPathSchema,
  AntigravityWorkInputSchema,
  BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
  getBuiltinRefineManuscriptSkillInstructions,
  getBuiltinRefineManuscriptSkillMeta,
  getWorkGraphBuiltinSkillInstructions,
  getWorkGraphBuiltinSkillsForWorkspace,
  LongBookIdSchema,
  materialPreview,
  parseSkillMarkdown,
  resolveMaterialMetadata,
  type AntigravityMappedSubagent,
  type CatalogIndexSnapshot,
  type CommandEnvelope,
  type OfficialAgentMappingSource
} from "@deepwrite/contracts";
import type { FolderCatalogStore } from "./folder-catalog-store";
import type { LongWorkspaceService } from "./long-workspace-service";
import { agentProjectFiles, antigravityAgentFile } from "./work-mapping-agents";
import {
  AGENT_DIRECTORIES,
  agentSkillPath,
  claimBookFolder,
  mappedNames,
  mappedPathAgent,
  MATERIAL_DIRECTORY,
  MATERIAL_INDEX_PATH,
  pendingPath,
  type MappedAgent
} from "./work-mapping-layout";

export type PrepareWork = Extract<
  CommandEnvelope,
  { type: "core.antigravity_prepare_work" }
>["payload"];
export interface ManifestEntry {
  path: string;
  kind: "fixed" | "material" | "skill";
  sha256: string;
  libraryId?: string;
  entryId?: string;
  baseRevision?: string;
  libraryTitle?: string;
  title?: string;
}
type Source = Omit<ManifestEntry, "sha256"> & { content: string };
interface MappedMaterialIndexEntry {
  libraryId: string;
  libraryTitle: string;
  title: string;
  path: string;
  name: string;
  nameSource: "configured" | "title" | "id";
  description: string;
  descriptionSource: "configured" | "excerpt" | "fallback";
}
/** Paths in the bundle uploaded for the official cloud agent. */
const CLOUD_MATERIAL_INDEX_PATH = "materials/INDEX.md";
const CLOUD_MATERIAL_RULE_PATH = ".agents/rules/materials.md";
export const ANTIGRAVITY_MATERIAL_RULE_PATH = `${AGENT_DIRECTORIES.antigravity}/rules/materials.md`;
const MAX_INLINE_MATERIAL_RULE_BYTES = 10_000;
const hash = sha256Hex;

export async function inspectMappingPath(path: string) {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink())
      throw new Error("Antigravity mapping cannot contain symbolic links.");
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function directory(path: string) {
  await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await inspectMappingPath(path))?.isDirectory())
    throw new Error("Invalid Antigravity directory.");
  return path;
}

export async function readMappedFile(path: string) {
  const stat = await inspectMappingPath(path);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024)
    throw new Error("Invalid Antigravity mapping file.");
  return readFile(path);
}

export async function mappingLocation(
  root: string,
  relativePath: string,
  create: boolean
) {
  if (!AntigravityMappingPathSchema.safeParse(relativePath).success)
    throw new Error("Invalid Antigravity manifest path.");
  const parts = relativePath.split("/");
  const fileName = parts.pop()!;
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    if (create) await directory(current);
    else {
      const stat = await inspectMappingPath(current);
      if (!stat) return undefined;
      if (!stat.isDirectory())
        throw new Error("Invalid Antigravity mapping directory.");
    }
  }
  return join(current, fileName);
}

async function pathExists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function hasExternalWorkspaceAncestors(start: string) {
  for (let parent = start; ; parent = dirname(parent)) {
    if (
      (await pathExists(join(parent, "AGENTS.md"))) ||
      (await pathExists(join(parent, ".git")))
    ) {
      return true;
    }
    if (dirname(parent) === parent) break;
  }
  return false;
}

async function assertIsolatedAncestors(start: string) {
  if (await hasExternalWorkspaceAncestors(start)) {
    throw new Error(
      "Antigravity profile cannot inherit external workspace rules."
    );
  }
}

export async function resolveAntigravityWorkspaceRoot(
  profileRoot: string,
  options: { create?: boolean; fallbackBase?: string } = {}
) {
  const defaultRoot = join(profileRoot, "antigravity");
  if (!(await hasExternalWorkspaceAncestors(defaultRoot))) return defaultRoot;
  const fallbackRoot = join(
    await realpath(options.fallbackBase ?? tmpdir()),
    `deepwrite-antigravity-${hash(profileRoot).slice(0, 16)}`
  );
  await assertIsolatedAncestors(fallbackRoot);
  if (options.create !== false) await directory(fallbackRoot);
  return fallbackRoot;
}

export async function prepareAntigravityDirectories(profile: string) {
  const profileRoot = await realpath(profile);
  const root = await directory(join(profileRoot, "antigravity"));
  const home = await directory(join(root, "home"));
  const tmp = await directory(join(root, "tmp"));
  const workspaceRoot = await resolveAntigravityWorkspaceRoot(profileRoot);
  const cwd = await directory(join(workspaceRoot, "catalog"));
  await assertIsolatedAncestors(cwd);
  const config = await directory(join(home, "config"));
  const mcp = join(config, "mcp_config.json");
  const emptyMcp = '{"mcpServers":{}}\n';
  if ((await readMappedFile(mcp))?.toString("utf8") !== emptyMcp)
    await writeFileAtomic(mcp, emptyMcp);
  return { root, workspaceRoot, home, tmp, cwd };
}

const slug = (name: string, id: string, native = false) =>
  `${
    name
      .toLowerCase()
      .replace(native ? /[^a-z0-9]+/gu : /[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 40) || "entry"
  }-${hash(id).slice(0, 12)}`;
export const SKILL_HEADER = /^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u;
export function mappedLibraryContent(
  kind: "material" | "skill",
  path: string,
  title: string,
  content: string
) {
  if (kind === "material") return content;
  const parsed = parseSkillMarkdown(content);
  const name = path.split("/").at(-2)!;
  const body = content.replace(SKILL_HEADER, "");
  const label = /^[a-z0-9-]+$/u.test(name) ? name : JSON.stringify(name);
  return `---\nname: ${label}\ndescription: ${JSON.stringify(parsed.valid ? parsed.description : title)}\n---\n${body}`;
}
const fixed = (path: string, content: string): Source => ({
  path,
  content,
  kind: "fixed"
});

export async function readMappingFiles(
  manifestPath: string,
  workId: string
): Promise<ManifestEntry[]> {
  const raw = await readMappedFile(manifestPath);
  if (!raw) return [];
  const manifest = JSON.parse(raw.toString("utf8")) as {
    version: number;
    workId: string;
    files: ManifestEntry[];
  };
  if (
    manifest.version !== 1 ||
    manifest.workId !== workId ||
    !Array.isArray(manifest.files)
  )
    throw new Error("Invalid Antigravity manifest.");
  return manifest.files;
}

export async function writeMappingFiles(
  manifestPath: string,
  workId: string,
  files: ManifestEntry[],
  previous: ManifestEntry[]
) {
  await writeFileAtomic(
    manifestPath,
    `${JSON.stringify({ version: 1, workId, files }, null, 2)}\n`
  );
  const retained = new Set(
    files.filter(({ kind }) => kind !== "fixed").map(({ sha256 }) => sha256)
  );
  for (const old of previous) {
    if (old.kind === "fixed" || retained.has(old.sha256)) continue;
    const path = await basePath(manifestPath, old.sha256);
    if (path)
      await unlink(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
  }
}

function basePath(manifestPath: string, sha256: string, create = false) {
  if (!/^[a-f0-9]{64}$/u.test(sha256))
    throw new Error("Invalid Antigravity manifest hash.");
  return mappingLocation(dirname(manifestPath), `bases/${sha256}.md`, create);
}

export async function readMappingBase(manifestPath: string, sha256: string) {
  const path = await basePath(manifestPath, sha256);
  const content = path ? await readMappedFile(path) : undefined;
  return content && hash(content) === sha256
    ? content.toString("utf8")
    : undefined;
}

export async function writeMappingBase(
  manifestPath: string,
  sha256: string,
  content: string
) {
  const path = (await basePath(manifestPath, sha256, true))!;
  const existing = await readMappedFile(path);
  if (!existing || hash(existing) !== sha256)
    await writeFileAtomic(path, content);
}

/** Deletes a file and the folders that it leaves empty. */
async function removeMappedFile(cwd: string, path: string) {
  await unlink(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  for (
    let folder = dirname(path);
    folder !== cwd && dirname(folder) !== folder;
    folder = dirname(folder)
  )
    try {
      await rmdir(folder);
    } catch {
      return;
    }
}

async function retireLegacyToolConfig(cwd: string) {
  const path = await mappingLocation(
    cwd,
    ".agents/plugins/deepwrite/mcp_config.json",
    false
  );
  if (!path) return;
  const raw = await readMappedFile(path);
  if (!raw) return;
  const config = JSON.parse(raw.toString("utf8"));
  const env = config?.mcpServers?.deepwrite?.env;
  if (
    env?.ELECTRON_RUN_AS_NODE === "1" &&
    typeof env.DEEPWRITE_AG_MCP_SOCKET === "string" &&
    typeof env.DEEPWRITE_AG_MCP_TOKEN_FILE === "string"
  ) {
    delete config.mcpServers.deepwrite;
    if (Object.keys(config.mcpServers).length)
      await writeJsonAtomic(path, config);
    else await removeMappedFile(cwd, path);
  }
}

async function prepareWorkDirectories(
  profile: string,
  workId: string,
  title: string
) {
  const { root, workspaceRoot, home, tmp } =
    await prepareAntigravityDirectories(profile);
  const works = await directory(join(workspaceRoot, "works"));
  await assertIsolatedAncestors(works);
  const cwd = await directory(
    join(works, await claimBookFolder(works, workId, title))
  );
  if (await inspectMappingPath(join(cwd, ".git")))
    throw new Error("Antigravity mapping must not be a repository.");
  return {
    workId,
    home,
    tmp,
    cwd,
    sessionsFile: resolve(root, "sessions.json")
  };
}

const rulesFile = (rules: string) =>
  fixed(
    ".agents/rules/deepwrite.md",
    `---\ntrigger: always_on\n---\n${rules}\n`
  );

function groupMaterialEntries(
  entries: readonly MappedMaterialIndexEntry[]
): { libraryTitle: string; entries: MappedMaterialIndexEntry[] }[] {
  const groups = new Map<
    string,
    { libraryTitle: string; entries: MappedMaterialIndexEntry[] }
  >();
  for (const entry of entries) {
    const group = groups.get(entry.libraryId);
    if (group) group.entries.push(entry);
    else
      groups.set(entry.libraryId, {
        libraryTitle: entry.libraryTitle,
        entries: [entry]
      });
  }
  return [...groups.values()];
}

function formatMaterialLabel(entry: MappedMaterialIndexEntry): string {
  const title = materialPreview(entry.title, 80) || entry.title;
  return entry.nameSource === "configured" && entry.name && entry.name !== title
    ? `${title} (${entry.name})`
    : title;
}

function formatMaterialLine(
  entry: MappedMaterialIndexEntry,
  summaryLength: number
): string {
  const base = `- ${formatMaterialLabel(entry)}: \`${entry.path}\``;
  if (summaryLength <= 0 || entry.descriptionSource === "fallback") return base;
  const summary = materialPreview(entry.description, summaryLength);
  return summary ? `${base} — ${summary}` : base;
}

function renderMaterialIndexFile(
  entries: readonly MappedMaterialIndexEntry[],
  root = "materials"
): string {
  const lines = [
    "# Mapped Materials Index",
    "",
    "Read-only index generated by DeepWrite. Do not edit this file.",
    "There is no directory-listing tool: never call `read_file` on `materials` or any subdirectory. Call `read_file` directly on the exact file paths listed below.".replaceAll(
      "materials",
      root
    ),
    "",
    `Total bound material entries: ${entries.length}`
  ];
  for (const { libraryTitle, entries: group } of groupMaterialEntries(
    entries
  )) {
    lines.push("", `## ${materialPreview(libraryTitle, 120) || libraryTitle}`);
    for (const entry of group) {
      lines.push(formatMaterialLine(entry, 120));
    }
  }
  return `${lines.join("\n")}\n`;
}

function renderMaterialRuleBody(
  entries: readonly MappedMaterialIndexEntry[],
  summaryLength: number,
  root: string,
  indexPath: string
): string {
  const header = [
    "---",
    "trigger: always_on",
    "---",
    "# Mapped Materials",
    "",
    `Bound materials are mapped under \`${root}/\` (${entries.length} total). There is no directory-listing tool: never call \`read_file\` on \`${root}\` or any subdirectory. Call \`read_file\` directly on the exact file paths below (full read-only index: \`${indexPath}\`).`
  ];
  const lines = [...header];
  for (const { libraryTitle, entries: group } of groupMaterialEntries(
    entries
  )) {
    lines.push("", `## ${materialPreview(libraryTitle, 120) || libraryTitle}`);
    for (const entry of group) {
      lines.push(formatMaterialLine(entry, summaryLength));
    }
  }
  return `${lines.join("\n")}\n`;
}

function renderMaterialRulesFile(
  entries: readonly MappedMaterialIndexEntry[],
  root = "materials",
  indexPath = CLOUD_MATERIAL_INDEX_PATH
): string {
  if (entries.length === 0) {
    return [
      "---",
      "trigger: always_on",
      "---",
      "# Mapped Materials",
      "",
      `No material libraries are currently bound to this work. There are no readable files under \`${root}/\`; do not call \`read_file\` on \`${root}\`.`,
      ""
    ].join("\n");
  }
  const withSummary = renderMaterialRuleBody(entries, 80, root, indexPath);
  if (Buffer.byteLength(withSummary, "utf8") <= MAX_INLINE_MATERIAL_RULE_BYTES)
    return withSummary;
  const pathsOnly = renderMaterialRuleBody(entries, 0, root, indexPath);
  if (Buffer.byteLength(pathsOnly, "utf8") <= MAX_INLINE_MATERIAL_RULE_BYTES)
    return pathsOnly;

  const headerLines = [
    "---",
    "trigger: always_on",
    "---",
    "# Mapped Materials",
    "",
    `Bound materials are mapped under \`${root}/\` (${entries.length} total). There is no directory-listing tool: never call \`read_file\` on \`${root}\` or any subdirectory. Call \`read_file\` directly on the exact file paths below or read \`${indexPath}\` for the full list.`
  ];
  const footerFor = (omitted: number) =>
    `\n... (${omitted} more material entries omitted here. Call \`read_file\` on \`${indexPath}\` to view all ${entries.length} entries.)\n`;
  const lines = [...headerLines];
  let included = 0;
  for (const { libraryTitle, entries: group } of groupMaterialEntries(
    entries
  )) {
    const heading = `## ${materialPreview(libraryTitle, 120) || libraryTitle}`;
    let headingAdded = false;
    for (const entry of group) {
      const entryLine = formatMaterialLine(entry, 0);
      const nextChunk = headingAdded ? [entryLine] : ["", heading, entryLine];
      const remainingAfter = entries.length - (included + 1);
      const candidate =
        `${[...lines, ...nextChunk].join("\n")}\n` +
        (remainingAfter > 0 ? footerFor(remainingAfter) : "");
      if (
        Buffer.byteLength(candidate, "utf8") > MAX_INLINE_MATERIAL_RULE_BYTES
      ) {
        return `${lines.join("\n")}\n${footerFor(entries.length - included)}`;
      }
      lines.push(...nextChunk);
      headingAdded = true;
      included += 1;
    }
  }
  return `${lines.join("\n")}\n`;
}

async function mappedWork(
  input: PrepareWork,
  index: CatalogIndexSnapshot,
  long: Pick<LongWorkspaceService, "open">
) {
  if (input.workType === "long") {
    const bookId = LongBookIdSchema.parse(input.workId);
    const { book } = await long.open({ bookId });
    return { workId: bookId, title: book.title, links: book };
  }
  const { workId } = AntigravityWorkInputSchema.parse(input);
  const work = index.books.find((book) => book.id === workId);
  if (!work || work.bookType !== input.workType)
    throw new Error(
      input.workType === "script"
        ? "Antigravity requires an existing script work."
        : input.workType === "wemedia"
          ? "Antigravity requires an existing WeMedia work."
          : "Antigravity requires an existing short work."
    );
  return { workId, title: work.title, links: work };
}

interface BoundEntry {
  kind: "material" | "skill";
  libraryId: string;
  libraryTitle: string;
  entryId: string;
  title: string;
  content: string;
  revision: string;
}

async function readBoundEntries(
  input: PrepareWork,
  catalog: Pick<FolderCatalogStore, "indexSnapshot" | "readDocument">,
  long: Pick<LongWorkspaceService, "open">
) {
  const index = await catalog.indexSnapshot();
  const { workId, title, links } = await mappedWork(input, index, long);
  const materialIds = new Set(
    Object.values(links.linkedMaterialIdsByKind).flat()
  );
  const skillIds = new Set(Object.values(links.linkedSkillIdsByKind).flat());
  const entries: BoundEntry[] = [];
  for (const [kind, libraries, ids] of [
    ["material", index.materials, materialIds],
    ["skill", index.skills, skillIds]
  ] as const) {
    for (const library of libraries) {
      if (!ids.has(library.id)) continue;
      for (const entry of library.entries) {
        const { content, revision } = await catalog.readDocument({
          target: "document",
          projectId: library.id,
          documentId: entry.id
        });
        entries.push({
          kind,
          libraryId: library.id,
          libraryTitle: library.title,
          entryId: entry.id,
          title: entry.title,
          content,
          revision
        });
      }
    }
  }
  return { workId, title, entries };
}

function materialIndexEntry(
  { entryId, title, content, libraryId, libraryTitle }: BoundEntry,
  path: string
): MappedMaterialIndexEntry {
  const { name, nameSource, description, descriptionSource } =
    resolveMaterialMetadata({ id: entryId, title, content });
  return {
    libraryId,
    libraryTitle,
    title,
    path,
    name,
    nameSource,
    description,
    descriptionSource
  };
}

const librarySource = (entry: BoundEntry, path: string): Source => ({
  path,
  kind: entry.kind,
  libraryId: entry.libraryId,
  entryId: entry.entryId,
  libraryTitle: entry.libraryTitle,
  title: entry.title,
  baseRevision: entry.revision,
  content: mappedLibraryContent(entry.kind, path, entry.title, entry.content)
});

/** The bundle uploaded for the official cloud agent. Its paths are fixed. */
export async function buildWorkMappingSources(
  input: PrepareWork,
  catalog: Pick<FolderCatalogStore, "indexSnapshot" | "readDocument">,
  long: Pick<LongWorkspaceService, "open">
): Promise<{
  workId: string;
  treeHash: string;
  sources: OfficialAgentMappingSource[];
}> {
  const { workId, entries } = await readBoundEntries(input, catalog, long);
  const members = nativeMembers(input.members);
  const roles = members
    .map(({ name, nativeName }) => `- ${JSON.stringify(name)}: ${nativeName}`)
    .join("\n");
  const rawSources: Source[] = [
    fixed(
      "AGENTS.md",
      `${input.instructions}\n${roles ? `\nAvailable subagents (use the names after the colon as TypeName):\n${roles}\n` : ""}`
    ),
    rulesFile(input.rules),
    ...members.map((member) =>
      fixed(
        `.agents/agents/${member.nativeName}.md`,
        antigravityAgentFile(member)
      )
    )
  ];
  const refine = getBuiltinRefineManuscriptSkillMeta("zh-CN");
  rawSources.push(
    fixed(
      `.agents/skills/${slug(BUILTIN_REFINE_MANUSCRIPT_SKILL_ID, BUILTIN_REFINE_MANUSCRIPT_SKILL_ID, true)}/SKILL.md`,
      `---\nname: ${BUILTIN_REFINE_MANUSCRIPT_SKILL_ID}\ndescription: ${JSON.stringify(refine.detail)}\n---\n${getBuiltinRefineManuscriptSkillInstructions("zh-CN")}\n`
    )
  );
  for (const skill of getWorkGraphBuiltinSkillsForWorkspace(input.workType)) {
    const name = slug(skill.id, skill.id, true);
    rawSources.push(
      fixed(
        `.agents/skills/${name}/SKILL.md`,
        `---\nname: ${skill.id}\ndescription: ${JSON.stringify(skill.descriptions["zh-CN"])}\n---\n${getWorkGraphBuiltinSkillInstructions(input.workType, skill.graphKind, "zh-CN")}\n`
      )
    );
  }
  const mappedMaterials: MappedMaterialIndexEntry[] = [];
  for (const entry of entries) {
    const name = slug(
      entry.title,
      `${entry.libraryId}:${entry.entryId}`,
      entry.kind === "skill"
    );
    const path =
      entry.kind === "material"
        ? `materials/${slug(entry.libraryTitle, entry.libraryId)}/${name}.md`
        : `.agents/skills/${name}/SKILL.md`;
    if (entry.kind === "material")
      mappedMaterials.push(materialIndexEntry(entry, path));
    rawSources.push(librarySource(entry, path));
  }
  rawSources.push(
    fixed(CLOUD_MATERIAL_RULE_PATH, renderMaterialRulesFile(mappedMaterials))
  );
  if (mappedMaterials.length > 0) {
    rawSources.push(
      fixed(CLOUD_MATERIAL_INDEX_PATH, renderMaterialIndexFile(mappedMaterials))
    );
  }
  const sorted: OfficialAgentMappingSource[] = rawSources
    .map((source) => ({
      ...source,
      sha256: hash(source.content),
      size: Buffer.byteLength(source.content, "utf8")
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const treeHash = hash(sorted.map((s) => `${s.path}\0${s.sha256}`).join("\n"));
  return { workId, treeHash, sources: sorted };
}

/** The files one local agent loads, under the names the author sees. */
function localSources(
  agent: MappedAgent,
  input: PrepareWork,
  entries: readonly BoundEntry[]
): Source[] {
  const materials = entries.filter(({ kind }) => kind === "material");
  const skills = entries.filter(({ kind }) => kind === "skill");
  const skillNames = mappedNames(
    skills.map(({ title, libraryTitle }) => ({ title, library: libraryTitle }))
  );
  const libraries = [
    ...new Map(materials.map((entry) => [entry.libraryId, entry.libraryTitle]))
  ];
  const libraryNames = mappedNames(
    libraries.map(([, title]) => ({ title })),
    [MATERIAL_INDEX_PATH.split("/")[1]!]
  );
  const index: MappedMaterialIndexEntry[] = [];
  const materialSources = libraries.flatMap(([libraryId], library) => {
    const group = materials.filter((entry) => entry.libraryId === libraryId);
    const names = mappedNames(group);
    return group.map((entry, position) => {
      const path = `${MATERIAL_DIRECTORY}/${libraryNames[library]}/${names[position]}.md`;
      index.push(materialIndexEntry(entry, path));
      return librarySource(entry, path);
    });
  });
  return [
    ...agentProjectFiles(agent, input, nativeMembers(input.members)).map(
      ({ path, content }) => fixed(path, content)
    ),
    ...(agent === "antigravity"
      ? [
          fixed(
            ANTIGRAVITY_MATERIAL_RULE_PATH,
            renderMaterialRulesFile(
              index,
              MATERIAL_DIRECTORY,
              MATERIAL_INDEX_PATH
            )
          )
        ]
      : []),
    ...(index.length
      ? [
          fixed(
            MATERIAL_INDEX_PATH,
            renderMaterialIndexFile(index, MATERIAL_DIRECTORY)
          )
        ]
      : []),
    ...materialSources,
    ...skills.map((entry, position) =>
      librarySource(entry, agentSkillPath(agent, skillNames[position]!))
    )
  ];
}

const nativeMembers = (members: PrepareWork["members"]) =>
  members.map((member) => ({
    ...member,
    nativeName: slug(member.name, member.id, true),
    tools: member.tools ?? (member.mcp ? ("full" as const) : ("read" as const))
  }));

export function mappedSubagents(
  members: PrepareWork["members"]
): AntigravityMappedSubagent[] {
  return members.map((member) => {
    const nativeName = slug(member.name, member.id, true);
    const id = member.id.trim().slice(0, 120) || nativeName;
    const name = member.name.trim().slice(0, 80) || nativeName;
    return {
      id,
      name,
      nativeName,
      ...(member.modelTier ? { modelTier: member.modelTier } : {})
    };
  });
}

const libraryKey = ({ kind, libraryId, entryId }: Omit<Source, "content">) =>
  `${kind}\0${libraryId}\0${entryId}`;

/**
 * Refreshes the shared files and the folder of the agent that is about to
 * run. Copies are matched by library entry, so an unsaved change follows a
 * renamed skill or material. The other agents' folders stay as they are.
 */
export async function prepareAntigravityMapping(
  profile: string,
  input: PrepareWork,
  catalog: Pick<FolderCatalogStore, "indexSnapshot" | "readDocument">,
  long: Pick<LongWorkspaceService, "open">
): Promise<{
  workId: string;
  home: string;
  tmp: string;
  cwd: string;
  sessionsFile: string;
  activePaths: string[];
  subagents?: AntigravityMappedSubagent[];
}> {
  const agent = input.agent ?? "antigravity";
  const { workId, title, entries } = await readBoundEntries(
    input,
    catalog,
    long
  );
  const sources = localSources(agent, input, entries);
  const subagents = mappedSubagents(input.members);
  const mapping = await prepareWorkDirectories(profile, workId, title);
  const { cwd } = mapping;
  // An interrupted older run can leave its bridge registered in this work.
  await retireLegacyToolConfig(cwd).catch((error: unknown) => {
    console.warn(
      "Could not retire the old Antigravity tool configuration",
      error
    );
  });
  const manifestPath = join(
    await directory(join(cwd, ".deepwrite")),
    "manifest.json"
  );
  const previous = await readMappingFiles(manifestPath, workId);
  const files: ManifestEntry[] = [];
  const oldByPath = new Map<string, ManifestEntry>();
  const oldByEntry = new Map<string, ManifestEntry>();
  for (const old of previous) {
    const owner = mappedPathAgent(old.path);
    if (owner && owner !== agent) files.push(old);
    else {
      oldByPath.set(old.path, old);
      // A skill changed in the old shared folder has no agent to return to.
      if (old.kind === "material" || (old.kind === "skill" && owner))
        oldByEntry.set(libraryKey(old), old);
    }
  }

  // Unsaved changes first leave the paths that new files may need.
  const parking = join(cwd, ".deepwrite", "moving");
  const targets = new Map(
    sources
      .filter(({ kind }) => kind !== "fixed")
      .map((source) => [libraryKey(source), source.path])
  );
  const reserved = new Set(files.map(({ path }) => path));
  const settled: { old: ManifestEntry; path: string; parked?: string }[] = [];
  for (const old of oldByPath.values()) {
    const path = await mappingLocation(cwd, old.path, false);
    const existing = path ? await readMappedFile(path) : undefined;
    if (!path || !existing) continue;
    if (old.kind === "fixed" || hash(existing) === old.sha256) continue;
    const key = libraryKey(old);
    const target =
      oldByEntry.get(key) === old && targets.has(key)
        ? targets.get(key)!
        : pendingPath(old.path, reserved);
    reserved.add(target);
    if (target === old.path) {
      settled.push({ old, path: target });
      continue;
    }
    const parked = join(await directory(parking), `${hash(old.path)}.md`);
    await rename(path, parked);
    settled.push({ old, path: target, parked });
  }
  const current = new Set([
    ...sources.map(({ path }) => path),
    ...settled.map(({ path }) => path)
  ]);
  for (const old of oldByPath.values()) {
    if (current.has(old.path)) continue;
    const path = await mappingLocation(cwd, old.path, false);
    if (path) await removeMappedFile(cwd, path);
  }
  for (const { path, parked } of settled)
    if (parked) await rename(parked, (await mappingLocation(cwd, path, true))!);
  await rmdir(parking).catch(() => undefined);

  const kept = new Map(settled.map(({ old, path }) => [path, old]));
  for (const { content, ...source } of sources) {
    const sha256 = hash(content);
    const entry: ManifestEntry = { ...source, sha256 };
    const old = kept.get(entry.path);
    if (old) {
      if (old.sha256 === sha256)
        await writeMappingBase(manifestPath, old.sha256, content);
      files.push({ ...entry, ...old, path: entry.path });
      kept.delete(entry.path);
      continue;
    }
    const path = (await mappingLocation(cwd, entry.path, true))!;
    const existing = await readMappedFile(path);
    if (entry.kind !== "fixed")
      await writeMappingBase(manifestPath, sha256, content);
    // An untracked file here is an interrupted move or the author's own work.
    // Tracking it against the source offers it for review instead of losing it.
    const untracked = entry.kind !== "fixed" && !oldByPath.has(entry.path);
    if (!existing || (!untracked && hash(existing) !== sha256))
      await writeFileAtomic(path, content);
    files.push(entry);
  }
  // A dirty, unbound copy stays in the manifest solely for writeback.
  for (const [path, old] of kept) files.push({ ...old, path });
  await writeMappingFiles(manifestPath, workId, files, previous);
  const activePaths = sources
    .filter(({ kind }) => kind !== "fixed")
    .map(({ path }) => path);
  return {
    ...mapping,
    activePaths,
    ...(subagents.length ? { subagents } : {})
  };
}

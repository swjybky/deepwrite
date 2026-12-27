import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { sha256Hex } from "@deepwrite/shared/node";
import {
  prepareAntigravityMapping,
  readMappingFiles,
  writeMappingBase
} from "./antigravity-mapping";
import {
  antigravityMappingChanges,
  applyAntigravityMappingWriteback
} from "./antigravity-writeback";
import {
  asCreativeBook,
  catalogFixture,
  FolderCatalogStore,
  join,
  makeTemporaryRoot,
  readFile,
  rm
} from "./folder-catalog-store.test-support";
import {
  AGENT_DIRECTORIES,
  mappedName,
  mappedNames,
  type MappedAgent
} from "./work-mapping-layout";

const long = {
  open: () => Promise.reject(new Error("Not a long work")),
  resolveProjectDirectory: () => Promise.reject(new Error("Not a long work"))
};
const input = {
  workType: "short" as const,
  workId: "book-existing",
  instructions: "Main role\n\n## Rules\nWork rules",
  rules: "Work rules",
  members: [
    {
      id: "reviewer",
      name: "审阅助手",
      description: "Review the draft",
      prompt: "Check continuity",
      mcp: false
    }
  ]
};
const agents = Object.keys(AGENT_DIRECTORIES) as MappedAgent[];

let root: string;
let works: string;
let store: FolderCatalogStore;
beforeEach(async () => {
  root = await makeTemporaryRoot("dw-work-map-");
  works = join(root, "antigravity", "works");
  store = new FolderCatalogStore({ userDataPath: root });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const prepare = (agent: MappedAgent, workId = input.workId) =>
  prepareAntigravityMapping(root, { ...input, agent, workId }, store, long);
const changes = () =>
  antigravityMappingChanges(root, input.workId, store, long);
const settle = (path: string, action: "apply" | "discard" | "overwrite") =>
  applyAntigravityMappingWriteback(
    root,
    { workId: input.workId, entries: [{ path, action }] },
    store,
    long
  );
const skillPath = (agent: MappedAgent, name = "正文技能") =>
  `${AGENT_DIRECTORIES[agent]}/skills/${name}/SKILL.md`;
const skillSource = async () =>
  (
    await store.readDocument({
      target: "document",
      projectId: "skill-existing",
      documentId: "skill-entry"
    })
  ).content;

it("keeps titles readable and tells same-named entries apart", () => {
  expect(mappedName('雨夜/来信: "终章"?')).toBe("雨夜／来信： ＂终章＂？");
  expect(mappedName("..hidden. ")).not.toMatch(/^\.|[. ]$/u);
  expect(mappedName("CON")).not.toBe("CON");
  expect(
    mappedNames([
      { title: "对话", library: "古言" },
      { title: "对话", library: "都市" },
      { title: "对话", library: "都市" },
      { title: "节奏", library: "都市" }
    ])
  ).toEqual(["对话（古言）", "对话（都市）", "对话（都市）（2）", "节奏"]);
  // Windows and macOS treat these as one file.
  expect(
    new Set(mappedNames([{ title: "Tone" }, { title: "tone" }])).size
  ).toBe(2);
});

it("gives every agent its own folder and touches no other agent's", async () => {
  await store.migrateSnapshot(catalogFixture());
  for (const agent of agents) {
    const { cwd, activePaths } = await prepare(agent);
    expect(activePaths).toContain(skillPath(agent));
    expect(
      activePaths.filter((path) => path.endsWith("SKILL.md"))
    ).toHaveLength(1);
    // Each folder on its own holds the skill and the member once.
    const files = await readdir(join(cwd, AGENT_DIRECTORIES[agent]), {
      recursive: true
    });
    expect(files.filter((name) => name.endsWith("SKILL.md"))).toHaveLength(1);
    expect(files.filter((name) => name.includes("审阅助手"))).toHaveLength(1);
  }
  expect(await readdir(works)).toEqual(["雨夜／来信"]);
  const book = join(works, "雨夜／来信");
  // No root AGENTS.md and no `.agents`, which several agents would share.
  expect((await readdir(book)).sort()).toEqual(
    [...Object.values(AGENT_DIRECTORIES), ".deepwrite", "素材"].sort()
  );
  const edited = join(book, skillPath("codex"));
  await writeFile(edited, "---\nname: x\n---\n只改 Codex");
  await prepare("claude-code");
  expect(await readFile(edited, "utf8")).toContain("只改 Codex");
  expect(
    await readFile(join(book, skillPath("claude-code")), "utf8")
  ).toContain("保持短句和悬念");
  expect(await changes()).toEqual([
    expect.objectContaining({ path: skillPath("codex"), source: "codex" })
  ]);
});

it("offers both versions when two agents changed the same skill", async () => {
  await store.migrateSnapshot(catalogFixture());
  const { cwd } = await prepare("codex");
  await prepare("pi");
  for (const agent of ["codex", "pi"] as const) {
    const path = join(cwd, skillPath(agent));
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace("保持短句和悬念", `${agent} 的改动`));
  }
  expect(await settle(skillPath("codex"), "apply")).toMatchObject([
    { status: "applied" }
  ]);
  expect(await skillSource()).toContain("codex 的改动");
  expect(await changes()).toMatchObject([
    { path: skillPath("pi"), source: "pi", conflict: true }
  ]);
  expect(await settle(skillPath("pi"), "apply")).toMatchObject([
    { status: "conflict" }
  ]);
  expect(await skillSource()).toContain("codex 的改动");
  expect(await settle(skillPath("pi"), "overwrite")).toMatchObject([
    { status: "applied" }
  ]);
  expect(await skillSource()).toContain("pi 的改动");
  expect(await changes()).toEqual([]);
});

it("follows a renamed book and separates books with the same title", async () => {
  const source = catalogFixture();
  source.books.push({ ...source.books[0]!, id: "book-other" });
  await store.migrateSnapshot(source);
  const [first, second] = await Promise.all([
    prepare("codex"),
    prepare("codex", "book-other")
  ]);
  expect((await readdir(works)).sort()).toEqual(
    ["雨夜／来信", "雨夜／来信（2）"].sort()
  );
  expect((await prepare("pi")).cwd).toBe(first.cwd);
  expect((await prepare("pi", "book-other")).cwd).toBe(second.cwd);
  await writeFile(join(first.cwd, "素材/人物素材/守夜人.md"), "未保存的改动");
  const book = asCreativeBook(
    (await store.indexSnapshot()).books.find(({ id }) => id === input.workId)
  );
  await store.updateBook({
    bookId: book.id,
    baseProjectRevision: book.projectRevision,
    title: "晴天"
  });
  const renamed = await prepare("codex");
  expect(renamed.cwd).toBe(join(first.cwd, "..", "晴天"));
  expect(await changes()).toMatchObject([{ title: "守夜人" }]);
  expect(await readdir(works)).toHaveLength(2);
});

it("moves a book mapped by an older version and keeps its unsaved changes", async () => {
  await store.migrateSnapshot(catalogFixture());
  const skill = await store.readDocument({
    target: "document",
    projectId: "skill-existing",
    documentId: "skill-entry"
  });
  const old = join(works, input.workId);
  const path = ".agents/skills/dw-0123456789ab/SKILL.md";
  const base = "---\nname: dw-0123456789ab\n---\n保持短句和悬念。";
  const files: Record<string, string> = {
    [path]: base,
    "AGENTS.md": "old rules",
    ".agents/rules/deepwrite.md": "old rules"
  };
  await mkdir(join(old, ".deepwrite"), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(old, name, ".."), { recursive: true });
    await writeFile(join(old, name), content);
  }
  const manifest = join(old, ".deepwrite", "manifest.json");
  await writeFile(
    manifest,
    JSON.stringify({
      version: 1,
      workId: input.workId,
      files: Object.entries(files).map(([name, content]) => ({
        path: name,
        kind: name === path ? "skill" : "fixed",
        sha256: sha256Hex(content),
        ...(name === path
          ? {
              libraryId: "skill-existing",
              entryId: "skill-entry",
              baseRevision: skill.revision
            }
          : {})
      }))
    })
  );
  await writeMappingBase(manifest, sha256Hex(base), base);
  await writeFile(join(old, path), base + "\n旧版里没保存的改动");

  const { cwd } = await prepare("codex");
  expect(await readdir(works)).toEqual(["雨夜／来信"]);
  expect((await readdir(cwd)).sort()).toEqual(
    [".codex", ".deepwrite", "素材"].sort()
  );
  const pending = await changes();
  expect(pending).toMatchObject([{ source: "legacy", conflict: false }]);
  expect(await settle(pending[0]!.path, "apply")).toMatchObject([
    { status: "applied" }
  ]);
  expect(await skillSource()).toContain("旧版里没保存的改动");
  await prepare("codex");
  expect(await changes()).toEqual([]);
  expect(await readFile(join(cwd, skillPath("codex")), "utf8")).toContain(
    "旧版里没保存的改动"
  );
  expect(
    (
      await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        input.workId
      )
    ).filter(({ kind }) => kind === "skill")
  ).toHaveLength(1);
});

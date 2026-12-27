import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createBlankDwPreset as blankPreset,
  type DwPreset
} from "@deepwrite/contracts";
import { toJsonFileText as toJsonText } from "@deepwrite/shared";
import { DwPresetError, DwPresetStore } from "./store";

function createBlankDwPreset(id: string): DwPreset {
  return blankPreset({ id, name: `预设 ${id}` });
}

let root: string;
let directory: string;
let clock: number;

function store(): DwPresetStore {
  let counter = 0;
  return new DwPresetStore({
    directory,
    now: () => (clock += 1_000),
    newId: () => `dwp-test${++counter}`
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-preset-"));
  directory = join(root, "presets");
  clock = 1_700_000_000_000;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function expectError(
  promise: Promise<unknown>,
  code: string,
  message?: string
) {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(DwPresetError);
  expect((error as DwPresetError).code).toBe(code);
  if (message) expect((error as DwPresetError).message).toContain(message);
  return error as DwPresetError;
}

describe("DwPresetStore", () => {
  it("creates a blank preset file named after its id", async () => {
    const created = await store().create("冷面掌世者");
    expect(created).toMatchObject({
      id: "dwp-test1",
      name: "冷面掌世者",
      version: 1
    });
    expect(created.groups).toHaveLength(6);
    expect(
      JSON.parse(await readFile(join(directory, "dwp-test1.json"), "utf8"))
    ).toEqual(created);
    expect(
      (await readdir(directory)).filter((name) => name.includes(".tmp"))
    ).toEqual([]);
  });

  it("installs a preset once under its own id and renames only on a name clash", async () => {
    const s = store();
    await s.create("冷面");
    const preset = { ...createBlankDwPreset("mkt_a_v1"), name: "冷面" };
    const first = await s.installPreset(preset);
    expect(first).toMatchObject({ renamed: true, alreadyInstalled: false });
    expect(first.preset.id).toBe("mkt_a_v1");
    expect(first.preset.name).not.toBe("冷面");

    const saved = await s.save({
      ...(await s.get("mkt_a_v1")),
      description: "我改过"
    });
    expect(await s.installPreset(preset)).toMatchObject({
      alreadyInstalled: true
    });
    expect(await s.get("mkt_a_v1")).toEqual(saved);
  });

  it("does not overwrite an installed preset it cannot read", async () => {
    await mkdir(directory, { recursive: true });
    const file = join(directory, "mkt_a_v1.json");
    await writeFile(file, "{", "utf8");
    await expectError(
      store().installPreset(createBlankDwPreset("mkt_a_v1")),
      "dwPreset.invalid"
    );
    expect(await readFile(file, "utf8")).toBe("{");
  });

  it("increments the version on save and rejects a stale version", async () => {
    const s = store();
    const created = await s.create("预设");
    const edited = { ...created, description: "新说明" };
    const saved = await s.save(edited);
    expect(saved).toMatchObject({ version: 2, description: "新说明" });
    expect((await s.get(created.id)).version).toBe(2);

    const error = await expectError(s.save(edited), "dwPreset.conflict");
    expect(error.details).toEqual({ expectedVersion: 1, actualVersion: 2 });
    expect((await s.get(created.id)).version).toBe(2);
    expect((await s.save(saved)).version).toBe(3);
  });

  it("rejects saving a preset that is not in the library or breaks the schema", async () => {
    const s = store();
    await expectError(
      s.save(createBlankDwPreset("ghost")),
      "dwPreset.not_found"
    );
    const created = await s.create("预设");
    await expectError(
      s.save({ ...created, modes: [] }),
      "dwPreset.invalid",
      "至少需要一个搭配"
    );
    await expectError(s.get("missing"), "dwPreset.not_found");
  });

  it("duplicates with a new id, a copy name and version 1", async () => {
    const s = store();
    const created = await s.create("预设");
    await s.save({ ...created, description: "原说明" });
    const first = await s.duplicate(created.id);
    const second = await s.duplicate(created.id);
    expect(first).toMatchObject({
      id: "dwp-test2",
      name: "预设（副本）",
      description: "原说明",
      version: 1
    });
    expect(second).toMatchObject({
      id: "dwp-test3",
      name: "预设（副本）（2）"
    });
    expect((await s.get(created.id)).version).toBe(2);
  });

  it("moves a deleted preset to the trash and restores it", async () => {
    const s = store();
    const created = await s.create("预设");
    await expect(s.delete(created.id)).resolves.toEqual({ id: created.id });
    expect((await s.list()).presets).toEqual([]);
    await expectError(s.get(created.id), "dwPreset.not_found");

    const [item] = await s.listTrash();
    expect(item).toMatchObject({ id: created.id, name: "预设" });
    const restored = await s.restore(item!.fileName);
    expect(restored).toMatchObject({
      renamed: false,
      preset: { id: created.id }
    });
    expect(await s.get(created.id)).toEqual(created);
    expect(await s.listTrash()).toEqual([]);
  });

  it("restores under a new id when the old one is taken", async () => {
    const s = store();
    const created = await s.create("预设");
    await s.delete(created.id);
    await writeFile(
      join(directory, `${created.id}.json`),
      toJsonText({ ...created, name: "占位" })
    );
    const [item] = await s.listTrash();
    const restored = await s.restore(item!.fileName);
    expect(restored.renamed).toBe(true);
    expect(restored.preset.id).not.toBe(created.id);
    expect((await s.list()).presets).toHaveLength(2);
    await expectError(s.restore("../escape.json"), "dwPreset.not_found");
  });

  it("lists summaries and reports damaged files without failing", async () => {
    const s = store();
    expect(await s.list()).toEqual({ presets: [], invalid: [] });
    const created = await s.create("好预设");
    await writeFile(join(directory, "broken.json"), "{ not json");
    await writeFile(
      join(directory, "other.json"),
      toJsonText(createBlankDwPreset("different"))
    );
    await writeFile(join(directory, "notes.txt"), "ignored");

    const listed = await s.list();
    expect(listed.presets).toEqual([
      expect.objectContaining({
        id: created.id,
        name: "好预设",
        version: 1,
        personaName: "掌世者",
        groupCount: 6,
        variantCount: 0,
        modeCount: 1
      })
    ]);
    expect(listed.invalid).toEqual([
      { fileName: "broken.json", reason: "文件不是有效的 JSON。" },
      { fileName: "other.json", reason: expect.stringContaining("不一致") }
    ]);
  });

  describe("import", () => {
    const file = (value: unknown) => Buffer.from(toJsonText(value), "utf8");

    it("keeps the id and name when they are free", async () => {
      const s = store();
      const result = await s.importBytes(
        file({ ...createBlankDwPreset("from-file"), name: "外来", version: 4 })
      );
      expect(result).toMatchObject({
        renamed: false,
        preset: { id: "from-file", name: "外来", version: 4 }
      });
      expect((await s.get("from-file")).name).toBe("外来");
    });

    it("saves a duplicate as 名称（2） under a new id", async () => {
      const s = store();
      const source = createBlankDwPreset("same");
      await s.importBytes(file(source));
      const again = await s.importBytes(file(source));
      expect(again.renamed).toBe(true);
      expect(again.preset).toMatchObject({
        id: "dwp-test1",
        name: `${source.name}（2）`
      });
      const third = await s.importBytes(file(source));
      expect(third.preset.name).toBe(`${source.name}（3）`);
      expect((await s.list()).presets).toHaveLength(3);
    });

    it("renames when only the name collides", async () => {
      const s = store();
      const created = await s.create("同名");
      const result = await s.importBytes(
        file({ ...createBlankDwPreset("new-id"), name: created.name })
      );
      expect(result.renamed).toBe(true);
      expect(result.preset.name).toBe("同名（2）");
    });

    it("explains why a file is refused and writes nothing", async () => {
      const s = store();
      const refuse = (bytes: Uint8Array, reason: string) =>
        expectError(s.importBytes(bytes), "dwPreset.invalid", reason);
      await refuse(Buffer.alloc(0), "文件是空的");
      await refuse(Buffer.from([0xff, 0xfe, 0x00, 0x41]), "UTF-8");
      await refuse(Buffer.from("{ nope"), "不是有效的 JSON");
      await refuse(Buffer.from("[]"), "顶层必须是 JSON 对象");
      await refuse(
        Buffer.from('{"format":"other"}'),
        "format 应为 deepwrite.dw-preset"
      );
      await refuse(
        file({ ...createBlankDwPreset("a"), schemaVersion: 2 }),
        "更新版本"
      );
      await refuse(
        file({ ...createBlankDwPreset("a"), modes: [] }),
        "至少需要一个搭配"
      );
      await refuse(
        file({
          ...createBlankDwPreset("a"),
          modes: [
            {
              id: "m",
              name: "m",
              instruction: "",
              requiredInputs: [],
              selection: { gone: null }
            }
          ]
        }),
        "不存在的部件组"
      );
      await refuse(Buffer.alloc(1_048_577, 0x20), "1 MB");
      expect((await s.list()).presets).toEqual([]);
    });

    it("accepts a UTF-8 file with a byte order mark", async () => {
      const bytes = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        file(createBlankDwPreset("with-bom"))
      ]);
      await expect(store().importBytes(bytes)).resolves.toMatchObject({
        preset: { id: "with-bom" }
      });
    });
  });

  describe("importPreset", () => {
    it("keeps the id and name of a preset that is not in the library yet", async () => {
      const result = await store().importPreset(createBlankDwPreset("copy"));
      expect(result).toMatchObject({
        renamed: false,
        preset: { id: "copy", name: "预设 copy" }
      });
    });

    it("saves a taken id or name as 名称（2） under a new id", async () => {
      const s = store();
      const source = createBlankDwPreset("same");
      await s.importPreset(source);
      const again = await s.importPreset(source);
      expect(again.renamed).toBe(true);
      expect(again.preset).toMatchObject({
        id: "dwp-test1",
        name: `${source.name}（2）`
      });
      expect((await s.get("dwp-test1")).name).toBe(`${source.name}（2）`);
      expect((await s.list()).presets).toHaveLength(2);
    });

    it("refuses an object that is not a valid preset", async () => {
      await expect(
        store().importPreset({ ...createBlankDwPreset("a"), modes: [] })
      ).rejects.toThrow();
      expect((await store().list()).presets).toEqual([]);
    });
  });

  it("serializes concurrent saves so only one wins a version", async () => {
    const s = store();
    const created = await s.create("预设");
    const outcomes = await Promise.allSettled([
      s.save({ ...created, description: "甲" }),
      s.save({ ...created, description: "乙" })
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected"
    ]);
    expect((await s.get(created.id)).version).toBe(2);
  });
});

describe("trash directory", () => {
  it("is not listed as a preset", async () => {
    const s = store();
    const created = await s.create("预设");
    await s.delete(created.id);
    await mkdir(join(directory, ".trash"), { recursive: true });
    expect((await s.list()).invalid).toEqual([]);
  });
});

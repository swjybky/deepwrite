import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { piCopyTools } from "./local-pi-copies";

let root: string;
const path = "materials/people/copy.md";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-pi-copies-"));
  await mkdir(join(root, "materials", "people"), { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function copy(content: string) {
  const file = join(root, path);
  await writeFile(file, content);
  const save = vi.fn(async (edit: { content: string }) => {
    await writeFile(file, edit.content);
  });
  const { call } = piCopyTools(
    { workId: "book", cwd: root, activePaths: [path] },
    save,
    true
  );
  return { call, file, save };
}

describe("Pi copy read permissions", () => {
  it("rejects whole writes after a truncated read and edits only a seen span", async () => {
    const original = `START${"a".repeat(63995)}UNREAD_TAIL`;
    const { call, file, save } = await copy(original);
    const result = await call("read", { path });
    expect(result.content[0]!.text).toContain("[Continue at offset 64000]");
    expect((await call("write", { path, content: "short" })).isError).toBe(
      true
    );
    expect(
      (await call("edit", { path, oldText: "UNREAD_TAIL", newText: "lost" }))
        .isError
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(
      (await call("edit", { path, oldText: "START", newText: "BEGIN" })).isError
    ).toBeFalsy();
    expect(await readFile(file, "utf8")).toBe(
      original.replace("START", "BEGIN")
    );
  });

  it.each([{ offset: 0 }, { limit: 64000 }, { offset: 0, limit: 64000 }])(
    "treats explicit pagination %j as a partial read, even for a short file",
    async (page) => {
      const { call, file, save } = await copy("alpha beta");
      await call("read", { path, ...page });
      expect((await call("write", { path, content: "new" })).isError).toBe(
        true
      );
      expect(save).not.toHaveBeenCalled();
      await call("read", { path });
      expect(
        (await call("write", { path, content: "new" })).isError
      ).toBeFalsy();
      expect(await readFile(file, "utf8")).toBe("new");
    }
  );

  it("keeps whole-file writes disabled even after reading every page", async () => {
    const original = `START${"a".repeat(63995)}UNREAD_TAIL`;
    const { call, file } = await copy(original);
    await call("read", { path, offset: 0, limit: 64000 });
    await call("read", { path, offset: 64000, limit: 64 });
    expect(
      (await call("write", { path, content: "replacement" })).isError
    ).toBe(true);
    expect(
      (
        await call("edit", {
          path,
          oldText: "UNREAD_TAIL",
          newText: "SAFE_TAIL"
        })
      ).isError
    ).toBeFalsy();
    expect(await readFile(file, "utf8")).toBe(
      original.replace("UNREAD_TAIL", "SAFE_TAIL")
    );
  });

  it("tracks pages only for the current version and requires a unique seen span", async () => {
    const { call, file, save } = await copy("first middle last");
    await call("read", { path, offset: 0, limit: 5 });
    await call("read", { path, offset: 13, limit: 4 });
    expect(
      (await call("edit", { path, oldText: "middle", newText: "changed" }))
        .isError
    ).toBe(true);
    await writeFile(file, "other middle last");
    await call("read", { path, offset: 13, limit: 4 });
    expect(
      (await call("edit", { path, oldText: "other", newText: "changed" }))
        .isError
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(
      (await call("edit", { path, oldText: "last", newText: "final" })).isError
    ).toBeFalsy();
    expect(await readFile(file, "utf8")).toBe("other middle final");
  });
});

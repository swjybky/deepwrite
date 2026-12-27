import { describe, expect, it } from "vitest";
import {
  syncItemSchema,
  syncKey,
  type SyncExit,
  type SyncItem,
  type SyncProblem,
  type SyncStatus
} from "@deepwrite/contracts";
import { connect, device, item, MemoryDav } from "./sync-test-support";

const KEY = "book:book_example";
const BASE = "第一行\n第二行\n第三行\n";

type Client = ReturnType<typeof device>;
const sync = (client: Client) => client.service.run({ kind: "sync" });
const body = (client: Client, key = KEY) =>
  client.workspace.get(key)?.files["draft.md"];
const problem = (status: SyncStatus, key = KEY): SyncProblem => {
  const found = status.problems.find((entry) => entry.key === key);
  if (!found) throw new Error(`no problem for ${key}`);
  return found;
};
const exitOf = <K extends SyncExit["kind"]>(entry: SyncProblem, kind: K) => {
  const found = entry.exits.find((exit) => exit.kind === kind);
  if (!found) throw new Error(`${entry.key} offers no ${kind}`);
  return found as Extract<SyncExit, { kind: K }>;
};
const leave = (client: Client, exit: SyncExit, key = KEY) =>
  client.service.run({ kind: "resolve", key, exit });

/** Two devices holding the same work. */
async function pair(initial: SyncItem[] = [item(BASE)]) {
  const dav = new MemoryDav();
  const a = device("a", dav, initial);
  const b = device("b", dav);
  const space = await connect(a);
  await connect(b, space);
  await sync(a);
  await sync(b);
  return { dav, a, b, space };
}
async function conflict() {
  const setup = await pair();
  setup.a.workspace.set(KEY, item("第一行 甲\n第二行\n第三行\n"));
  setup.b.workspace.set(KEY, item("第一行 乙\n第二行\n第三行\n"));
  await sync(setup.a);
  const status = await sync(setup.b);
  return { ...setup, status };
}
/** Everything in step, on both devices and in the cloud. */
async function expectSettled(...clients: Client[]) {
  for (const client of [...clients, ...clients]) await sync(client);
  for (const client of clients) {
    const status = await client.service.check();
    expect(status.problems).toEqual([]);
    expect(
      status.items.filter(
        (entry) => entry.included && (entry.dirty || entry.remoteDirty)
      )
    ).toEqual([]);
  }
}

describe("both devices changed the same place", () => {
  it("merges changes to different places without asking", async () => {
    const { a, b } = await pair();
    a.workspace.set(KEY, item("第一行 甲\n第二行\n第三行\n"));
    b.workspace.set(KEY, item("第一行\n第二行\n第三行 乙\n"));
    await sync(a);
    expect((await sync(b)).problems).toEqual([]);
    await sync(a);
    expect(body(a)).toBe("第一行 甲\n第二行\n第三行 乙\n");
    expect(body(b)).toBe(body(a));
  });

  it("settles with this device's version and keeps the other one", async () => {
    const { a, b, status } = await conflict();
    const entry = problem(status);
    expect(entry.reason).toBe("conflict");
    const after = await leave(b, exitOf(entry, "use-local"));
    expect(after.problems).toEqual([]);
    expect(after.history[0]).toMatchObject({ key: KEY, reason: "not-chosen" });
    await expectSettled(a, b);
    expect(body(a)).toBe("第一行 乙\n第二行\n第三行\n");
  });

  it("settles with the cloud version and keeps this device's one", async () => {
    const { a, b, status } = await conflict();
    const after = await leave(b, exitOf(problem(status), "use-version"));
    expect(body(b)).toBe("第一行 甲\n第二行\n第三行\n");
    await b.service.restore(after.history[0]!.id);
    expect(body(b)).toBe("第一行 乙\n第二行\n第三行\n");
    await expectSettled(a, b);
    expect(body(a)).toBe("第一行 乙\n第二行\n第三行\n");
  });

  it("keeps both as two works", async () => {
    const { a, b, status } = await conflict();
    await leave(b, exitOf(problem(status), "keep-both"));
    await expectSettled(a, b);
    for (const client of [a, b]) {
      expect(
        [...client.workspace.values()].map((entry) => entry.files["draft.md"])
      ).toEqual(
        expect.arrayContaining([
          "第一行 甲\n第二行\n第三行\n",
          "第一行 乙\n第二行\n第三行\n"
        ])
      );
      expect(client.workspace.size).toBe(2);
    }
  });

  it("does not hold up other works, and lists the conflict until it is settled", async () => {
    const { a, b } = await conflict();
    b.workspace.set("book:other", item("新书", "other"));
    const status = await sync(b);
    expect(problem(status).reason).toBe("conflict");
    await sync(a);
    expect(body(a, "book:other")).toBe("新书");
  });

  it("reads the newest cloud version when settling, and never overwrites text typed meanwhile", async () => {
    const { a, b, status } = await conflict();
    a.workspace.set(KEY, item("第一行 甲 又改\n第二行\n第三行\n"));
    await sync(a);
    const apply = b.options.workspace.apply;
    b.options.workspace.apply = async (...args) => {
      b.workspace.set(KEY, item("传输期间继续编辑"));
      return apply(...args);
    };
    const exit = exitOf(problem(status), "use-version");
    const failed = problem(await leave(b, exit));
    expect(failed.exits.map(({ kind }) => kind)).toEqual(["retry", "skip"]);
    expect(body(b)).toBe("传输期间继续编辑");
    b.options.workspace.apply = apply;
    await leave(b, exit);
    expect(body(b)).toBe("第一行 甲 又改\n第二行\n第三行\n");
    await expectSettled(a, b);
  });

  it("lets a third device choose between two cloud versions", async () => {
    const { dav, a, b, space } = await pair();
    a.workspace.set(KEY, item("甲\n第二行\n第三行\n"));
    b.workspace.set(KEY, item("乙\n第二行\n第三行\n"));
    // Both publish before seeing the other.
    const early = new Map(dav.files);
    await sync(a);
    const fromA = new Map(dav.files);
    dav.files.clear();
    for (const [path, content] of early) dav.files.set(path, content);
    await sync(b);
    for (const [path, content] of fromA)
      if (!early.has(path) || early.get(path) !== content)
        dav.files.set(path, content);
    const c = device("c", dav);
    await connect(c, space);
    const entry = problem(await sync(c));
    expect(entry.reason).toBe("versions");
    expect(entry.versions).toHaveLength(2);
    const after = await leave(c, entry.exits[1]!);
    expect(after.problems).toEqual([]);
    await expectSettled(c, a, b);
    expect(body(a)).toBe(body(c));
  });
});

describe("settling a batch of sync problems", () => {
  const OTHER = "book:other";
  const LIBRARY = "skill-library:skill_example";
  const library = (text: string): SyncItem => ({
    id: "skill_example",
    kind: "skill-library",
    title: "写作技能",
    files: { "deepwrite.json": "{}", "skill.md": text }
  });
  const linked = (text: string): SyncItem => ({
    ...item(text),
    files: {
      "deepwrite.json": JSON.stringify({ linkedSkillIds: ["skill_example"] }),
      "draft.md": text
    }
  });
  async function conflicts() {
    const setup = await pair([
      linked("原文"),
      item("另一本", "other"),
      library("技能")
    ]);
    for (const [client, name] of [
      [setup.a, "甲"],
      [setup.b, "乙"]
    ] as const) {
      client.workspace.set(KEY, linked(`原文${name}`));
      client.workspace.set(OTHER, item(`另一本${name}`, "other"));
      client.workspace.set(LIBRARY, library(`技能${name}`));
    }
    await sync(setup.a);
    const status = await sync(setup.b);
    expect(status.problems.map(({ reason }) => reason)).toEqual([
      "conflict",
      "conflict",
      "conflict"
    ]);
    return { ...setup, status };
  }
  const settle = (
    client: Client,
    status: SyncStatus,
    kind: Exclude<SyncExit["kind"], "update-app">,
    keys = [KEY, OTHER, LIBRARY]
  ) =>
    client.service.run({
      kind: "resolve-all",
      items: keys.map((key) => ({
        key,
        exit: exitOf(problem(status, key), kind)
      }))
    });
  const texts = (client: Client) => [
    body(client),
    body(client, OTHER),
    client.workspace.get(LIBRARY)?.files["skill.md"]
  ];

  it.each([
    ["use-local", ["原文乙", "另一本乙", "技能乙"]],
    ["use-version", ["原文甲", "另一本甲", "技能甲"]]
  ] as const)(
    "%s wins everywhere and the rest can be restored",
    async (kind, expected) => {
      const { a, b, status } = await conflicts();
      const after = await settle(b, status, kind);
      expect(after.problems).toEqual([]);
      expect(after.progress).toMatchObject({ completed: 3, total: 3 });
      expect(
        after.history
          .filter((entry) => entry.reason === "not-chosen")
          .map((entry) => entry.key)
          .sort()
      ).toEqual([KEY, OTHER, LIBRARY].sort());
      await expectSettled(a, b);
      expect(texts(a)).toEqual(expected);
      expect(texts(b)).toEqual(expected);
    }
  );

  it.each(["local", "cloud"])(
    "cancels the whole batch if a %s version changed before confirmation",
    async (side) => {
      const { a, b, status } = await conflicts();
      if (side === "cloud") {
        a.workspace.delete(OTHER);
        await sync(a);
      } else b.workspace.set(OTHER, item("刚刚写的", "other"));
      const before = texts(b);
      await expect(settle(b, status, "use-version")).rejects.toThrow(
        "同步状态已发生变化"
      );
      expect(texts(b)).toEqual(before);
      expect((await b.service.status()).history).toEqual(status.history);
    }
  );

  it("handles opposite deletions separately and keeps the removed works in history", async () => {
    const ids = ["first", "second"];
    const { a, b } = await pair([
      item(BASE),
      item("另一本", "other"),
      ...ids.map((id) => item("保留", id))
    ]);
    a.workspace.delete(KEY);
    a.workspace.delete(OTHER);
    for (const id of ids) {
      a.workspace.set(`book:${id}`, item(`修订${id}`, id));
      b.workspace.delete(`book:${id}`);
    }
    await sync(a);
    const after = await settle(b, await sync(b), "use-version", [KEY, OTHER]);
    const remaining = ids.map((id) => `book:${id}`);
    expect(after.problems).toMatchObject(
      remaining.map((key) => ({ key, reason: "deleted-here" }))
    );
    expect(
      after.history
        .filter(({ reason }) => reason === "before-delete")
        .map(({ key }) => key)
        .sort()
    ).toEqual([KEY, OTHER]);
    expect(b.workspace.size).toBe(0);
    const restored = await settle(b, after, "use-version", remaining);
    expect(restored.problems).toEqual([]);
    expect(remaining.map((key) => body(b, key))).toEqual([
      "修订first",
      "修订second"
    ]);
  });

  it("repairs multiple damaged uploads using their own local copies", async () => {
    const { a, b, dav } = await pair([item(BASE), item("原文", "other")]);
    const before = new Set(dav.files.keys());
    a.workspace.set(KEY, item("远端"));
    a.workspace.set(OTHER, item("另一份远端", "other"));
    await sync(a);
    for (const path of dav.files.keys())
      if (!before.has(path) && path.includes("/objects/"))
        dav.files.set(path, "broken");
    const after = await settle(b, await sync(b), "repair-cloud", [KEY, OTHER]);
    expect(after.problems).toEqual([]);
    await expectSettled(b, a);
    expect([body(a), body(a, OTHER)]).toEqual([BASE, "原文"]);
  });

  it("keeps both copies of each selected work without settling the library", async () => {
    const { b, status } = await conflicts();
    const after = await settle(b, status, "keep-both", [KEY, OTHER]);
    expect(after.problems.map(({ key }) => key)).toEqual([LIBRARY]);
    expect(
      [...b.workspace.values()].map((work) => work.files["draft.md"])
    ).toEqual(
      expect.arrayContaining(["原文甲", "原文乙", "另一本甲", "另一本乙"])
    );
    expect(after.progress).toMatchObject({ completed: 4, total: 4 });
  });

  it.each(["skip", "fetch-from-cloud"] as const)(
    "%s on several unreadable works leaves other problems alone",
    async (kind) => {
      const { b } = await pair([
        item(BASE),
        item("另一本", "other"),
        item("未选择", "later")
      ]);
      for (const key of b.workspace.keys()) b.unreadable.set(key, key);
      b.workspace.clear();
      const before = await sync(b);
      if (kind === "skip") await b.options.credentials.delete("webdav");
      const after = await settle(b, before, kind, [KEY, OTHER]);
      expect(after.problems.map(({ key }) => key)).toEqual(["book:later"]);
      if (kind === "skip") {
        expect(after.config?.excludedKeys).toEqual([KEY, OTHER]);
        expect(b.workspace.size).toBe(0);
      } else expect([body(b), body(b, OTHER)]).toEqual([BASE, "另一本"]);
    }
  );

  it("rechecks unreadable devices together and ignores them without transferring works", async () => {
    const { b, dav, space } = await pair();
    for (const name of ["c", "d"]) {
      const peer = device(name, dav, [item(name, name)]);
      await connect(peer, space);
      await sync(peer);
      for (const path of dav.files.keys())
        if (path.includes(`/devices/${peer.metadata()!.deviceId}/`))
          dav.files.set(path, "{broken");
    }
    const status = await b.service.check();
    const keys = status.problems.map(({ key }) => key);
    expect(keys).toHaveLength(2);
    b.workspace.set(KEY, item("本机改动"));
    const writes = dav.puts.length;
    const again = await settle(b, status, "retry", keys);
    expect(again.problems).toHaveLength(2);
    expect((await settle(b, again, "ignore-device", keys)).problems).toEqual(
      []
    );
    expect(dav.puts).toHaveLength(writes);
    expect((await b.service.check()).problems).toEqual([]);
  });

  it("leaves conflicts it was not asked about waiting", async () => {
    const { b, status } = await conflicts();
    const after = await settle(b, status, "use-version", [OTHER, LIBRARY]);
    expect(after.problems).toMatchObject([{ key: KEY, reason: "conflict" }]);
    expect(body(b)).toBe("原文乙");
  });

  it("settles the others when one of them fails", async () => {
    const { b, status } = await conflicts();
    const apply = b.options.workspace.apply;
    b.options.workspace.apply = async (key, ...rest) => {
      if (key === OTHER) throw new Error("disk full");
      return apply(key, ...rest);
    };
    const after = await settle(b, status, "use-version");
    expect(after.problems).toMatchObject([{ key: OTHER, reason: "failed" }]);
    expect(texts(b)).toEqual(["原文甲", "另一本乙", "技能甲"]);
  });
});

describe("pull and push", () => {
  it("pulls beside unfinished changes and leaves those waiting", async () => {
    const { a, b } = await pair();
    a.workspace.set(KEY, item("第一行 甲\n第二行\n第三行\n"));
    await sync(a);
    b.workspace.set(KEY, item("第一行\n第二行\n第三行 乙\n"));
    const status = await b.service.run({ kind: "pull" });
    expect(body(b)).toBe("第一行 甲\n第二行\n第三行 乙\n");
    expect(status.items[0]).toMatchObject({ dirty: true, remoteDirty: false });
    await sync(a);
    expect(body(a)).toBe("第一行 甲\n第二行\n第三行\n");
    await b.service.run({ kind: "push" });
    await expectSettled(a, b);
    expect(body(a)).toBe("第一行 甲\n第二行\n第三行 乙\n");
  });

  it("remembers what it pulled when a later work fails", async () => {
    const { a, b } = await pair([item(BASE), item("另一本", "other")]);
    a.workspace.set(KEY, item("第一行 甲\n第二行\n第三行\n"));
    a.workspace.set("book:other", item("另一本 甲", "other"));
    await sync(a);
    b.workspace.set(KEY, item("第一行\n第二行\n第三行 乙\n"));
    const apply = b.options.workspace.apply;
    b.options.workspace.apply = async (key, expected, next, options) => {
      if (key === "book:other") throw new Error("disk full");
      return apply(key, expected, next, options);
    };
    await b.service.run({ kind: "pull" });
    expect(b.metadata()?.baselines[KEY]?.item?.files["draft.md"]).toBe(
      "第一行 甲\n第二行\n第三行\n"
    );
  });

  it("pushes only what the cloud has not changed meanwhile", async () => {
    const { a, b } = await pair([item(BASE), item("另一本", "other")]);
    a.workspace.set(KEY, item("甲\n第二行\n第三行\n"));
    await sync(a);
    b.workspace.set(KEY, item("第一行\n第二行\n乙\n"));
    b.workspace.set("book:other", item("另一本 乙", "other"));
    const status = await b.service.run({ kind: "push" });
    expect(status.problems).toEqual([]);
    expect(body(b)).toBe("第一行\n第二行\n乙\n");
    await a.service.run({ kind: "pull" });
    expect(body(a, "book:other")).toBe("另一本 乙");
    expect(body(a)).toBe("甲\n第二行\n第三行\n");
  });

  it("still lists a conflict that a push leaves alone", async () => {
    const { b } = await conflict();
    const status = await b.service.run({ kind: "push" });
    expect(status.problems).toMatchObject([{ key: KEY, reason: "conflict" }]);
  });

  it("dates a finished run even while a conflict waits, but not a failed one", async () => {
    const { b, dav } = await conflict();
    b.options.runtime.now = () => "2026-09-09T01:00:00.000Z";
    const waiting = await b.service.run({ kind: "sync" });
    expect(waiting.problems).toHaveLength(1);
    expect(waiting.lastSuccessAt).toBe("2026-09-09T01:00:00.000Z");

    b.options.runtime.now = () => "2026-09-10T01:00:00.000Z";
    dav.get = async () => {
      throw new Error("offline");
    };
    dav.list = dav.get as never;
    await b.service.run({ kind: "sync" }).catch(() => undefined);
    expect(b.metadata()?.lastSuccessAt).toBe("2026-09-09T01:00:00.000Z");
  });

  it("makes the cloud match this device", async () => {
    const { a, b } = await conflict();
    const status = await b.service.run({ kind: "overwrite", side: "cloud" });
    expect(status.problems).toEqual([]);
    await expectSettled(a, b);
    expect(body(a)).toBe("第一行 乙\n第二行\n第三行\n");
  });

  it("makes this device match the cloud without deleting what only it has", async () => {
    const { a, b } = await conflict();
    b.workspace.set("book:mine", item("只在本机", "mine"));
    const status = await b.service.run({ kind: "overwrite", side: "local" });
    expect(status.problems).toEqual([]);
    expect(body(b)).toBe("第一行 甲\n第二行\n第三行\n");
    expect(body(b, "book:mine")).toBe("只在本机");
    expect(status.history.some((entry) => entry.key === KEY)).toBe(true);
    await expectSettled(a, b);
  });
});

describe("deletions", () => {
  const chapters = (files: Record<string, string>): SyncItem => ({
    ...item(BASE),
    files: { ...item(BASE).files, ...files }
  });

  it("applies a deleted chapter by itself and can bring it back", async () => {
    const { a, b } = await pair([
      chapters({ "chapters/1.md": "一", "chapters/2.md": "二" })
    ]);
    a.workspace.set(KEY, chapters({ "chapters/1.md": "一" }));
    await sync(a);
    const status = await sync(b);
    expect(status.problems).toEqual([]);
    expect(b.workspace.get(KEY)?.files["chapters/2.md"]).toBeUndefined();
    await b.service.restore(status.history[0]!.id);
    expect(b.workspace.get(KEY)?.files["chapters/2.md"]).toBe("二");
  });

  it("asks before a whole work disappears, and both answers finish", async () => {
    for (const keep of [true, false]) {
      const { a, b } = await pair();
      a.workspace.delete(KEY);
      await sync(a);
      const entry = problem(await sync(b));
      expect(entry.reason).toBe("deleted-in-cloud");
      expect(body(b)).toBe(BASE);
      const status = await leave(
        b,
        exitOf(entry, keep ? "use-local" : "use-version")
      );
      expect(body(b)).toBe(keep ? BASE : undefined);
      if (!keep)
        expect(status.history[0]).toMatchObject({ reason: "before-delete" });
      await expectSettled(a, b);
      expect(body(a)).toBe(keep ? BASE : undefined);
    }
  });
});

describe("a work this device cannot read", () => {
  async function unreadable() {
    const setup = await pair();
    setup.b.workspace.delete(KEY);
    setup.b.unreadable.set(KEY, KEY);
    return { ...setup, status: await sync(setup.b) };
  }

  it("is not taken for a deletion and comes back from the cloud", async () => {
    const { a, b, status } = await unreadable();
    await sync(a);
    expect(body(a)).toBe(BASE);
    const entry = problem(status);
    expect(entry).toMatchObject({
      reason: "local-unreadable",
      title: "测试作品"
    });
    const after = await leave(b, exitOf(entry, "fetch-from-cloud"));
    expect(after.problems).toEqual([]);
    expect(body(b)).toBe(BASE);
    await expectSettled(a, b);
  });

  it("can be left out", async () => {
    const { b, status } = await unreadable();
    const after = await leave(b, exitOf(problem(status), "skip"));
    expect(after.problems).toEqual([]);
    expect((await sync(b)).problems).toEqual([]);
  });
});

describe("references to libraries", () => {
  const library = (id: string): SyncItem => ({
    kind: "material-library",
    id,
    title: id,
    files: { "deepwrite.json": JSON.stringify({ id }) }
  });
  const work = (libraries: string[]): SyncItem => ({
    ...item(BASE),
    files: {
      "deepwrite.json": JSON.stringify({
        schemaVersion: 4,
        id: "book_example",
        linkedMaterialIdsByKind: { reference: libraries }
      }),
      "draft.md": BASE
    }
  });
  const references = (client: Client): unknown =>
    JSON.parse(client.workspace.get(KEY)!.files["deepwrite.json"]!)
      .linkedMaterialIdsByKind.reference;

  it("drops a reference to a library that no longer exists", async () => {
    const { a, b } = await pair([work(["material-x"])]);
    await expectSettled(a, b);
    expect(references(a)).toEqual([]);
    expect(references(b)).toEqual([]);
  });

  it("syncs a referenced library that is switched off on its own", async () => {
    const dav = new MemoryDav();
    const a = device("a", dav, [work(["material-x"]), library("material-x")]);
    const b = device("b", dav);
    const space = await connect(a);
    await connect(b, space);
    const { config } = await a.service.status();
    await a.service.configure({
      ...config!,
      excludedKeys: ["material-library:material-x"]
    });
    expect((await sync(a)).problems).toEqual([]);
    expect((await sync(b)).problems).toEqual([]);
    expect(references(b)).toEqual(["material-x"]);
    expect(b.workspace.has("material-library:material-x")).toBe(true);
  });

  it("deletes a library elsewhere although works still point to it", async () => {
    const { a, b } = await pair([work(["material-x"]), library("material-x")]);
    a.workspace.delete("material-library:material-x");
    a.workspace.set(KEY, work([]));
    await sync(a);
    b.workspace.set(KEY, {
      ...work(["material-x"]),
      files: { ...work(["material-x"]).files, "draft.md": `${BASE}乙\n` }
    });
    const status = await sync(b);
    const entry = problem(status, "material-library:material-x");
    await leave(b, exitOf(entry, "use-version"), entry.key);
    await expectSettled(a, b);
    expect(b.workspace.has("material-library:material-x")).toBe(false);
    expect(references(b)).toEqual([]);
    expect(body(a)).toBe(`${BASE}乙\n`);
  });
});

describe("damage in the cloud", () => {
  it("skips one unreadable device record instead of stopping everything", async () => {
    const { dav, a, b, space } = await pair();
    const c = device("c", dav, [item("丙", "c_book")]);
    await connect(c, space);
    await sync(c);
    for (const path of dav.files.keys())
      if (path.includes(`/devices/${c.metadata()!.deviceId}/`))
        dav.files.set(path, "{broken");
    a.workspace.set(KEY, item("甲"));
    await sync(a);
    const status = await sync(b);
    expect(body(b)).toBe("甲");
    const entry = status.problems.find(
      ({ reason }) => reason === "device-unreadable"
    )!;
    const after = await leave(b, exitOf(entry, "ignore-device"), entry.key);
    expect(after.problems).toEqual([]);
    expect((await sync(b)).problems).toEqual([]);
    // The device repairs its own record the next time it syncs.
    c.workspace.set("book:c_book", item("丙 新", "c_book"));
    expect((await sync(c)).problems).toEqual([]);
    await sync(b);
    expect(body(b, "book:c_book")).toBe("丙 新");
  });

  it("replaces damaged files with the copy on this device", async () => {
    const { dav, a, b } = await pair();
    a.workspace.set(KEY, item("甲\n第二行\n第三行\n"));
    const before = new Set(dav.files.keys());
    await sync(a);
    for (const path of dav.files.keys())
      if (!before.has(path) && path.includes("/objects/"))
        dav.files.set(path, "broken");
    const entry = problem(await sync(b));
    expect(entry.reason).toBe("cloud-damaged");
    const after = await leave(b, exitOf(entry, "repair-cloud"));
    expect(after.problems).toEqual([]);
    await expectSettled(b, a);
  });
});

describe("interruptions", () => {
  it("knows what arrived when publishing fails afterwards", async () => {
    const { dav, a, b } = await pair();
    a.workspace.set(KEY, item("甲\n第二行\n第三行\n"));
    await sync(a);
    b.workspace.set(KEY, item("第一行\n第二行\n乙\n"));
    dav.beforePut = async (path) => {
      if (path.includes("/commits/")) throw new Error("offline");
    };
    await expect(sync(b)).rejects.toThrow();
    dav.beforePut = null;
    expect(body(b)).toBe("甲\n第二行\n乙\n");
    b.workspace.set(KEY, item("甲 再改\n第二行\n乙\n"));
    expect((await sync(b)).problems).toEqual([]);
    await expectSettled(a, b);
    expect(body(a)).toBe("甲 再改\n第二行\n乙\n");
  });

  it("keeps listing a conflict when a later run cannot reach the cloud", async () => {
    const { dav, b } = await conflict();
    const list = dav.list.bind(dav);
    dav.list = async () => {
      throw new Error("offline");
    };
    await expect(sync(b)).rejects.toThrow();
    dav.list = list;
    expect(problem(await b.service.status()).reason).toBe("conflict");
  });
});

describe("changing the way of syncing", () => {
  it("continues a space used before without turning works into conflicts", async () => {
    const dav = new MemoryDav();
    const a = device("a", dav, [item(BASE)]);
    const b = device("b", dav);
    const first = await connect(a);
    await connect(b, first);
    await sync(a);
    await sync(b);
    // The device moves to a second space and works there.
    await connect(a);
    a.workspace.set(KEY, item("第一行 甲\n第二行\n第三行\n"));
    const second = await sync(a);
    expect(second.problems).toEqual([]);
    b.workspace.set(KEY, item("第一行\n第二行\n第三行 乙\n"));
    await sync(b);

    const [other] = second.otherSpaces;
    await a.service.switchSpace(other!.id);
    expect((await sync(a)).problems).toEqual([]);
    expect(body(a)).toBe("第一行 甲\n第二行\n第三行 乙\n");
    await expectSettled(a, b);
  });
});

describe("editing the connection", () => {
  it("does not carry the space over to another folder", async () => {
    const a = device("a", new MemoryDav(), [item(BASE)]);
    const elsewhere = new MemoryDav();
    const here = a.options.transport;
    a.options.transport = (config, password) =>
      config.provider === "webdav" && config.directory === "Second"
        ? elsewhere
        : here(config, password);
    const first = await connect(a);
    await sync(a);
    const config = (await a.service.status()).config!;
    if (config.provider === "official") throw new Error("unexpected");
    await a.service.connect({ ...config, directory: "Second" }, "");
    const moved = await a.service.join(null);
    expect(moved.config?.spaceId).not.toBe(first);
    expect(moved.otherSpaces.map((space) => space.directory)).toEqual([
      "DeepWriteSync"
    ]);
    const back = await a.service.switchSpace(moved.otherSpaces[0]!.id);
    expect(back.config?.spaceId).toBe(first);
    expect((await sync(a)).problems).toEqual([]);
  });
});

describe("kept versions", () => {
  it("keeps the last five per work", async () => {
    const { a, b } = await pair();
    for (let index = 1; index <= 7; index++) {
      a.workspace.set(KEY, item(`第 ${index} 稿`));
      await sync(a);
      await sync(b);
    }
    const { history } = await b.service.status();
    expect(history).toHaveLength(5);
    const contents = await Promise.all(
      history.map(async ({ id }) => {
        const version = await b.options.local.version(id);
        return syncItemSchema.parse(version).files["draft.md"];
      })
    );
    expect(contents.sort()).toEqual([2, 3, 4, 5, 6].map((n) => `第 ${n} 稿`));
    expect(
      [...b.localFiles.keys()].filter((name) =>
        name.startsWith("device-sync-history/")
      )
    ).toHaveLength(6);
  });

  it("identifies kept versions by the work they belong to", async () => {
    const { b, status } = await conflict();
    const after = await leave(b, exitOf(problem(status), "use-version"));
    const version = await b.options.local.version(after.history[0]!.id);
    expect(syncKey(version!)).toBe(KEY);
  });
});

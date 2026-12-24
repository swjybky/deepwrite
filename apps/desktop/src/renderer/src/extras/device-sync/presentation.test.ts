import { afterEach, describe, expect, it } from "vitest";
import type {
  SyncCommand,
  SyncProblem,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import { syncProgressTitle } from "../../../../localization/sync-display-text";
import { setAppLanguage } from "../../i18n";
import {
  settleConflicts,
  syncOverview,
  syncProblemText,
  syncResultMessage,
  syncTime
} from "./presentation";

afterEach(() => setAppLanguage("zh-CN", "zh-CN"));

type Item = SyncStatus["items"][number];
const item = (key: string, value: Partial<Item> = {}): Item => ({
  key,
  title: key,
  kind: "book",
  included: true,
  dirty: false,
  remoteDirty: false,
  remoteDevice: null,
  remoteAt: null,
  ...value
});
const problem = (
  key: string,
  reason: SyncProblem["reason"] = "conflict"
): SyncProblem => ({
  key,
  title: key,
  reason,
  versions: [
    {
      deviceId: "phone",
      deviceName: "我的手机",
      at: "2026-12-23T02:00:00.000Z",
      deleted: false
    }
  ],
  exits: [{ kind: "use-local" }, { kind: "use-version", deviceId: "phone" }]
});
const status = (value: Partial<SyncStatus> = {}): SyncStatus => ({
  config: null,
  credentialSaved: false,
  deviceId: "pc",
  firstSyncConfirmed: true,
  lastCheckedAt: "2026-12-23T02:00:00.000Z",
  lastSuccessAt: null,
  progress: { phase: "complete", total: 0, completed: 0, title: "" },
  devices: [],
  history: [],
  items: [],
  issues: [],
  problems: [],
  otherSpaces: [],
  ...value
});

describe("sync overview", () => {
  const items = [
    item("book:both", { dirty: true, remoteDirty: true }),
    item("book:up", { dirty: true }),
    item("book:down", { remoteDirty: true }),
    item("book:conflict", { dirty: true, remoteDirty: true }),
    item("book:skipped", { dirty: true, included: false })
  ];

  it("counts each item once and leaves out what waits for a choice or is switched off", () => {
    const view = syncOverview(
      status({
        items,
        problems: [problem("book:conflict"), problem("book:skipped")]
      })
    );
    expect(view.conflicts.map(({ key }) => key)).toEqual(["book:conflict"]);
    expect(view.changes.map(({ key }) => key)).toEqual([
      "book:both",
      "book:up",
      "book:down"
    ]);
    expect([view.pull, view.push]).toEqual([2, 1]);
  });

  it("puts choices before problems before changes in the headline", () => {
    const changed = status({ items });
    expect(syncOverview(changed).headline).toBe("4 项改动待同步");
    const failed = problem("book:up", "failed");
    expect(syncOverview({ ...changed, problems: [failed] }).headline).toBe(
      "1 项需要处理"
    );
    expect(
      syncOverview({
        ...changed,
        problems: [failed, problem("book:conflict")]
      }).headline
    ).toBe("1 项需要你选一下");
    expect(syncOverview(status()).headline).toBe("两边一致");
    // Nothing is known about the cloud before the first look at it.
    expect(syncOverview(status({ lastCheckedAt: null })).headline).toBe(
      "还没检查云端"
    );
  });

  it("names the device behind a deletion, in the current language", () => {
    const deleted = problem("book:a", "deleted-in-cloud");
    expect(syncProblemText(deleted, status())).toBe(
      "我的手机删除了它，本机又改过"
    );
    setAppLanguage("en-US", "en-US");
    expect(syncProblemText(deleted, status())).toBe(
      "Deleted on 我的手机, edited here since"
    );
  });
});

describe("settling all conflicts", () => {
  it("takes the newest cloud version of each, never a deletion", () => {
    const [version] = problem("book:a").versions;
    const several: SyncProblem = {
      ...problem("book:b"),
      versions: [
        { ...version!, at: null },
        { ...version!, deviceId: "pad", at: "2026-12-23T03:00:00.000Z" },
        {
          ...version!,
          deviceId: "old",
          at: "2026-12-23T04:00:00.000Z",
          deleted: true
        }
      ]
    };
    expect(settleConflicts([problem("book:a"), several], "cloud")).toEqual({
      kind: "resolve-all",
      items: [
        { key: "book:a", exit: { kind: "use-version", deviceId: "phone" } },
        { key: "book:b", exit: { kind: "use-version", deviceId: "pad" } }
      ]
    });
  });

  it("counts only its own items as still open", () => {
    const command = settleConflicts(
      [problem("book:a"), problem("book:b")],
      "local"
    );
    const after = (...keys: string[]) =>
      syncResultMessage(
        command,
        status({ problems: keys.map((key) => problem(key)) })
      );
    expect(after("book:other")).toEqual({ text: "已处理好", done: true });
    expect(after("book:b")).toEqual({
      text: "1 项需要你处理",
      done: false
    });
  });
});

describe("sync result message", () => {
  const ran = (
    uploaded: number,
    downloaded: number,
    value: Partial<SyncStatus> = {}
  ) =>
    status({
      progress: {
        phase: "complete",
        total: 0,
        completed: 0,
        ...syncProgressTitle("syncSummary", { uploaded, downloaded })
      },
      ...value
    });

  it("sums up what moved and what is left to the user", () => {
    expect(syncResultMessage({ kind: "sync" }, ran(1, 2))).toEqual({
      text: "拉取 2 项、推送 1 项",
      done: true
    });
    expect(
      syncResultMessage(
        { kind: "sync" },
        ran(0, 2, { problems: [problem("book:a")] })
      )
    ).toEqual({ text: "拉取 2 项、1 项需要你处理", done: false });
  });

  it.each<[SyncCommand, string]>([
    [{ kind: "sync" }, "已经是最新"],
    [{ kind: "pull" }, "云端没有新内容"],
    [{ kind: "push" }, "本机没有要推送的"]
  ])("says so when nothing had to move: %o", (command, text) => {
    expect(syncResultMessage(command, ran(0, 0))?.text).toBe(text);
  });

  it("explains a push that new cloud content held back", () => {
    const blocked = ran(0, 0, {
      items: [item("book:both", { dirty: true, remoteDirty: true })]
    });
    expect(syncResultMessage({ kind: "push" }, blocked)?.text).toBe(
      "云端有 1 项新内容，请点“同步”"
    );
  });

  it("does not call a problem solved while it is still there", () => {
    const command: SyncCommand = {
      kind: "resolve",
      key: "book:a",
      exit: { kind: "retry" }
    };
    expect(
      syncResultMessage(command, ran(0, 0, { problems: [problem("book:a")] }))
    ).toEqual({ text: "还没处理好，请看这一项的说明", done: false });
    expect(syncResultMessage(command, ran(0, 0))?.done).toBe(true);
    expect(
      syncResultMessage(
        { ...command, exit: { kind: "skip" } },
        ran(0, 0),
        "长夜灯塔"
      )?.text
    ).toBe("已跳过《长夜灯塔》，可在“设置”里重新开启");
  });
});

it("tells today and yesterday by the calendar, not by 24 hours", () => {
  const now = new Date(2026, 11, 23, 0, 30);
  expect(syncTime(new Date(2026, 11, 23, 0, 10).toISOString(), now)).toMatch(
    /^今天 /
  );
  expect(syncTime(new Date(2026, 11, 22, 23, 50).toISOString(), now)).toMatch(
    /^昨天 /
  );
  expect(
    syncTime(new Date(2026, 11, 21, 23, 50).toISOString(), now)
  ).not.toMatch(/今天|昨天/);
});

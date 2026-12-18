import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalControlError } from "../../external-control/errors";
import {
  createRemoteToolExecutor,
  type RemoteApprovalIntent
} from "./executor";
import type { RemoteCallContext } from "./types";
import type { ExternalControl } from "../../external-control";

const paths: string[] = [];
afterEach(async () => {
  await Promise.all(
    paths.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  );
});
const approved = async () => true;
const ctx = (): RemoteCallContext => ({
  auth: {
    tenantId: "tenant",
    deviceId: "device",
    subjectId: "subject",
    grantId: "grant",
    grantVersion: 1,
    scope: "mcp:tools",
    expiresAt: new Date(Date.now() + 90_000).toISOString()
  },
  epoch: "epoch",
  traceId: "trace",
  deadline: Date.now() + 65_000
});
async function setup(
  confirm: (
    intent: RemoteApprovalIntent,
    signal: AbortSignal
  ) => Promise<boolean> = approved
) {
  const directory = await mkdtemp(join(tmpdir(), "dw-grants-"));
  paths.push(directory);
  const callRemote = vi.fn<ExternalControl["callRemote"]>(
    async (_tool, _args, _grant, guard) => {
      guard();
      return {};
    }
  );
  let service = "https://a.test";
  const options = {
    directory,
    externalControl: {
      callRemote,
      remoteLongPreview: vi.fn<ExternalControl["remoteLongPreview"]>()
    },
    confirm,
    serviceId: () => service,
    check: () => {}
  };
  return {
    executor: createRemoteToolExecutor(options),
    callRemote,
    directory,
    changeService: () => {
      service = "https://b.test";
    },
    options
  };
}
const signal = () => new AbortController().signal;
describe("Main remote tool execution", () => {
  it("uses the reviewed work and impact for token-only approvals under the same grant", async () => {
    const confirm = vi.fn(async (_intent: RemoteApprovalIntent) => true);
    const { executor, options, callRemote } = await setup(confirm);
    const c = ctx();
    await executor.authorize(c, signal());
    const token = { previewToken: "single-use" };
    const workId = "longbook_sample";
    const updatedAt = "2026-12-17T00:00:00.000Z";
    const operations = [{ type: "volume.delete", id: "volume_test" }];
    callRemote.mockResolvedValueOnce(token);
    await executor.invoke(
      c,
      "preview_long_structure",
      { workId, operations },
      signal()
    );
    const owner = callRemote.mock.calls[0]![5]?.remotePreviewOwner;
    expect(owner).toBeTruthy();
    options.externalControl.remoteLongPreview.mockReturnValue({
      workId,
      updatedAt,
      expectedImpact: {
        impact: {
          createdEntityIds: [],
          updatedEntityIds: [],
          deletedEntityIds: ["volume_test", "chapter_test"],
          createdFileIds: [],
          deletedFileIds: ["file_test"],
          documentWriteProposalIds: []
        }
      }
    });
    await executor.invoke(c, "manage_long_structure", token, signal());
    expect(options.externalControl.remoteLongPreview).toHaveBeenCalledWith(
      owner,
      token.previewToken
    );
    expect(confirm.mock.calls.at(-1)?.[0]).toMatchObject({
      tool: "manage_long_structure",
      targets: { workId, updatedAt, deletedEntityIds: "2", deletedFileIds: "1" }
    });
    expect(callRemote.mock.calls[1]![1]).toEqual(token);
    expect(callRemote.mock.calls[1]![5]?.remotePreviewOwner).toBe(owner);
  });

  it("coalesces concurrent approval requests and persists only a service-, principal- and version-bound grant", async () => {
    let decide!: (choice: boolean) => void;
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          decide = r;
        })
    );
    const { executor, changeService, options } = await setup(confirm);
    const c = ctx();
    const a = executor.authorize(c, signal());
    const b = executor.authorize({ ...c, traceId: "other" }, signal());
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    decide(true);
    await Promise.all([a, b]);
    expect(await executor.list()).toHaveLength(1);
    const restored = createRemoteToolExecutor(options);
    await restored.authorize(c, signal());
    expect(confirm).toHaveBeenCalledTimes(1);
    await expect(
      restored.invoke(
        { ...c, auth: { ...c.auth, subjectId: "other" } },
        "get_app_status",
        {},
        signal()
      )
    ).rejects.toMatchObject({ code: "external.unauthorized" });
    await expect(
      restored.invoke(
        { ...c, auth: { ...c.auth, grantVersion: 2 } },
        "get_app_status",
        {},
        signal()
      )
    ).rejects.toMatchObject({ code: "external.unauthorized" });
    changeService();
    expect(await restored.list()).toEqual([]);
    await expect(
      restored.invoke(c, "get_app_status", {}, signal())
    ).rejects.toMatchObject({ code: "external.unauthorized" });
  });
  it("cools down a refused grant and cancels a pending operation before dispatch", async () => {
    let allow = false;
    let waiting: AbortSignal | undefined;
    const confirm = vi.fn(
      async (intent: RemoteApprovalIntent, s: AbortSignal) => {
        if (intent.kind === "grant") return allow;
        waiting = s;
        return new Promise<boolean>((resolve) =>
          s.addEventListener("abort", () => resolve(false), { once: true })
        );
      }
    );
    const { executor, callRemote } = await setup(confirm);
    const c = ctx();
    await expect(executor.authorize(c, signal())).rejects.toHaveProperty(
      "code",
      "external.unauthorized"
    );
    await expect(executor.authorize(c, signal())).rejects.toHaveProperty(
      "code",
      "external.unauthorized"
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    await executor.forget();
    allow = true;
    await executor.authorize(c, signal());
    const controller = new AbortController();
    const write = executor.invoke(
      c,
      "manage_work",
      { action: "create", type: "short", title: "中文", genre: "悬疑" },
      controller.signal
    );
    const rejected = expect(write).rejects.toHaveProperty(
      "code",
      "external.unauthorized"
    );
    await vi.waitFor(() => expect(waiting).toBeDefined());
    controller.abort();
    await rejected;
    expect(waiting!.aborted).toBe(true);
    expect(callRemote).not.toHaveBeenCalled();
  });
  it("isolates run control and continuation, preserves owner stop after revocation and audits without content", async () => {
    const { executor, callRemote, directory } = await setup();
    const c = ctx(),
      other = { ...c, auth: { ...c.auth, grantId: "other" } };
    await executor.authorize(c, signal());
    await executor.authorize(other, signal());
    callRemote.mockResolvedValueOnce({
      runId: "run",
      sessionId: "conversation",
      status: "running"
    });
    await executor.invoke(
      c,
      "run_agent",
      { workId: "book", message: "private story marker" },
      signal()
    );
    expect(callRemote.mock.calls[0]![1]).toMatchObject({
      newConversation: true
    });
    for (const name of ["get_agent_run", "stop_agent_run"]) {
      await expect(
        executor.invoke(other, name, { runId: "run" }, signal())
      ).rejects.toHaveProperty("code", "external.unauthorized");
    }
    await expect(
      executor.invoke(
        other,
        "run_agent",
        { workId: "book", message: "next", sessionId: "conversation" },
        signal()
      )
    ).rejects.toHaveProperty("code", "external.unauthorized");
    await executor.forget(c.auth.grantId);
    expect(await executor.runs()).toEqual([{ runId: "run", grantId: "grant" }]);
    callRemote.mockResolvedValueOnce({ status: "stopped", runId: "run" });
    await executor.stopRun("run");
    expect(callRemote.mock.calls[1]![0]).toBe("stop_agent_run");
    expect(await executor.runs()).toEqual([]);
    expect(
      await readFile(join(directory, "activity.jsonl"), "utf8")
    ).not.toContain("private story marker");
  });
  it("preserves a renewed assignment when a late revoke arrives, and checks resource revisions inside the write queue", async () => {
    let target = "original";
    const confirm = async (intent: RemoteApprovalIntent) => {
      if (intent.kind === "operation") {
        expect(intent.targets.resourceRevision).toMatch(/^[a-f0-9]{64}$/);
        target = "edited";
      }
      return true;
    };
    const { executor, callRemote } = await setup(confirm);
    const c = ctx();
    await executor.authorize(c, signal());
    const renewed = { ...c, auth: { ...c.auth, grantVersion: 2 } };
    await executor.authorize(renewed, signal());
    await executor.revoke(c.auth.grantId, 1);
    expect(await executor.list()).toMatchObject([{ grantVersion: 2 }]);
    let deleted = false;
    callRemote.mockImplementation(
      async (name, _args, _owner, guard, _signal, hooks) => {
        guard();
        if (name === "get_work") return { title: target };
        await hooks?.beforeDispatch?.();
        deleted = true;
        return {};
      }
    );
    await expect(
      executor.invoke(
        renewed,
        "manage_work",
        { action: "delete", workId: "w" },
        signal()
      )
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    expect(deleted).toBe(false);
  });

  it("carries an approval across a renewal without asking again, but not across a revoke", async () => {
    const confirm = vi.fn(approved);
    const { executor } = await setup(confirm);
    const c = ctx();
    await executor.authorize(c, signal());
    await executor.renew(c.auth.grantId, 1);
    const renewed = { ...c, auth: { ...c.auth, grantVersion: 2 } };
    await executor.authorize(renewed, signal());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(await executor.list()).toMatchObject([{ grantVersion: 2 }]);
    await expect(executor.authorize(c, signal())).resolves.toBeUndefined();
    expect(confirm).toHaveBeenCalledTimes(2);
    await executor.revoke(c.auth.grantId, 2);
    const next = { ...c, auth: { ...c.auth, grantVersion: 3 } };
    await executor.authorize(next, signal());
    expect(confirm).toHaveBeenCalledTimes(3);
  });

  it("keeps commit evidence and shows an unknown delivery after a lost writer, including after restart", async () => {
    const { executor, callRemote, options, directory } = await setup();
    const c = ctx();
    const row = {
      time: new Date().toISOString(),
      tool: "get_app_status",
      client: "grant",
      target: { epoch: c.epoch, traceId: "earlier" },
      result: "returned"
    };
    await writeFile(
      join(directory, "activity.jsonl"),
      (JSON.stringify(row) + "\n").repeat(1200)
    );
    await executor.authorize(c, signal());
    let finish!: () => void;
    callRemote.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = () => r({ id: "new-work" });
        })
    );
    const request = executor.invoke(
      c,
      "manage_work",
      { action: "create", type: "short", title: "中文", genre: "悬疑" },
      signal()
    );
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await executor.transportLost(c);
    finish();
    await request;
    const restored = createRemoteToolExecutor(options);
    const activity = await restored.recentActivity();
    expect(activity).toHaveLength(50);
    expect(activity[0]).toMatchObject({
      phase: "unknown",
      traceId: c.traceId,
      tool: "manage_work"
    });
    expect(activity).toContainEqual(
      expect.objectContaining({ phase: "committed", tool: "manage_work" })
    );
    expect(
      (await readFile(join(directory, "activity.jsonl"), "utf8"))
        .trim()
        .split("\n").length
    ).toBeLessThan(1100);
    await restored.transportLost(c, "manage_work");
    expect((await restored.recentActivity())[0]).toMatchObject({
      phase: "unknown"
    });
  });

  it("transfers a single remote run, fencing pending control from its previous grant", async () => {
    let waiting: AbortSignal | undefined;
    const confirm = async (
      intent: RemoteApprovalIntent,
      signal: AbortSignal
    ) => {
      if (!waiting && intent.kind === "operation" && intent.targets.sessionId) {
        waiting = signal;
        return new Promise<boolean>((resolve) =>
          signal.addEventListener("abort", () => resolve(false), { once: true })
        );
      }
      return true;
    };
    const { executor, callRemote } = await setup(confirm);
    const a = ctx(),
      b = { ...a, auth: { ...a.auth, grantId: "receiver" } };
    await executor.authorize(a, signal());
    await executor.authorize(b, signal());
    callRemote.mockResolvedValueOnce({
      status: "running",
      runId: "run",
      sessionId: "conversation"
    });
    await executor.invoke(
      a,
      "run_agent",
      { workId: "w", message: "first" },
      signal()
    );
    const previous = executor.invoke(
      a,
      "run_agent",
      { workId: "w", message: "continue", sessionId: "conversation" },
      signal()
    );
    const rejected = expect(previous).rejects.toHaveProperty(
      "code",
      "external.unauthorized"
    );
    await vi.waitFor(() => expect(waiting).toBeDefined());
    const foreign = {
      ...a,
      auth: { ...a.auth, grantId: "foreign", deviceId: "another-device" }
    };
    await executor.authorize(foreign, signal());
    await expect(executor.transferRun("run", "foreign")).rejects.toHaveProperty(
      "code",
      "external.unauthorized"
    );
    const expired = {
      ...a,
      auth: {
        ...a.auth,
        grantId: "expired",
        expiresAt: new Date(Date.now() + 30_000).toISOString()
      }
    };
    await executor.authorize(expired, signal());
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      await expect(
        executor.transferRun("run", "expired")
      ).rejects.toHaveProperty("code", "external.unauthorized");
    } finally {
      clock.mockRestore();
    }
    await executor.transferRun("run", "receiver");
    await rejected;
    expect(waiting!.aborted).toBe(true);
    await expect(
      executor.invoke(a, "stop_agent_run", { runId: "run" }, signal())
    ).rejects.toHaveProperty("code", "external.unauthorized");
    await expect(
      executor.invoke(
        b,
        "run_agent",
        { workId: "w", message: "continue", sessionId: "conversation" },
        signal()
      )
    ).rejects.toHaveProperty("code", "external.unauthorized");
    callRemote.mockResolvedValueOnce({ runId: "run", status: "stopped" });
    expect(
      await executor.invoke(b, "stop_agent_run", { runId: "run" }, signal())
    ).toMatchObject({ status: "stopped" });
    expect(callRemote).toHaveBeenCalledTimes(2);
  });

  it("redacts native diagnostic data in both domain errors and successful tool diagnostics", async () => {
    const { executor, callRemote } = await setup();
    const c = ctx();
    await executor.authorize(c, signal());
    callRemote.mockRejectedValueOnce(
      new ExternalControlError(
        "external.stale_revision",
        "secret-secret /Users/dev/private"
      )
    );
    await expect(
      executor.invoke(
        c,
        "read_document",
        { workId: "w", documentId: "d" },
        signal()
      )
    ).rejects.toMatchObject({
      code: "external.stale_revision",
      message: expect.not.stringContaining("secret")
    });
    callRemote.mockResolvedValueOnce({
      presets: [],
      invalid: [{ fileName: "C:\\Users\\dev\\preset.json", reason: "secret" }]
    });
    expect(await executor.invoke(c, "list_presets", {}, signal())).toEqual({
      presets: [],
      invalid: [{ fileName: "preset.json", reason: "Invalid preset file." }]
    });
  });
});

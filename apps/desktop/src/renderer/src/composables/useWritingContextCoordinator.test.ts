import {
  createEnvelope,
  createShortWorkspaceContentRevision,
  type DeepWriteApi
} from "@deepwrite/contracts";
import { effectScope, ref } from "vue";
import { expect, it, vi } from "vitest";
import { systemEventCenter } from "../events/systemEventCenter";
import { notifyWritingContextUpdated } from "./writingContextSync";
import { useWritingContextCoordinator } from "./useWritingContextCoordinator";

it("refreshes externally changed context without substituting the old draft's save revision", async () => {
  const scope = effectScope();
  const readWritingContext = vi.fn(async () => ({
    bookId: "book-1",
    workspaceType: "short" as const,
    content: "initial",
    truncated: false
  }));
  const writeWritingContext = vi.fn(async () => ({
    bookId: "book-1",
    workspaceType: "short" as const
  }));
  const coordinator = scope.run(() =>
    useWritingContextCoordinator({
      bookId: ref("book-1"),
      api: () =>
        ({
          readWritingContext,
          writeWritingContext
        }) as unknown as DeepWriteApi["catalog"],
      notifications: { success: vi.fn(), error: vi.fn() }
    })
  )!;
  try {
    await vi.waitFor(() => expect(coordinator.content.value).toBe("initial"));
    readWritingContext.mockResolvedValueOnce({
      bookId: "book-1",
      workspaceType: "short",
      content: "external update",
      truncated: false
    });
    systemEventCenter.publish(
      createEnvelope(
        "externalControl.resource_changed",
        { domain: "work" as const, resourceId: "book-1" },
        { id: "context-event" }
      )
    );
    await vi.waitFor(() =>
      expect(coordinator.content.value).toBe("external update")
    );
    const expectedRevision = createShortWorkspaceContentRevision("initial");
    writeWritingContext.mockRejectedValueOnce(new Error("conflict"));
    const completion = { expectedRevision, succeed: vi.fn(), fail: vi.fn() };
    await coordinator.save("my draft", completion);
    expect(writeWritingContext).toHaveBeenCalledWith({
      bookId: "book-1",
      content: "my draft",
      expectedRevision
    });
    expect(completion.fail).toHaveBeenCalledOnce();
    expect(coordinator.content.value).toBe("external update");
  } finally {
    scope.stop();
  }
});

it("permits explicit desktop repair of a known truncated context", async () => {
  const scope = effectScope();
  const readWritingContext = vi.fn(async () => ({
    bookId: "book-1",
    workspaceType: "script" as const,
    content: "truncated",
    truncated: true
  }));
  const writeWritingContext = vi.fn(async () => ({
    bookId: "book-1",
    workspaceType: "script" as const
  }));
  const coordinator = scope.run(() =>
    useWritingContextCoordinator({
      bookId: ref("book-1"),
      api: () =>
        ({
          readWritingContext,
          writeWritingContext
        }) as unknown as DeepWriteApi["catalog"],
      notifications: { success: vi.fn(), error: vi.fn() }
    })
  )!;
  try {
    await vi.waitFor(() => expect(coordinator.content.value).toBe("truncated"));
    const completion = {
      expectedRevision: createShortWorkspaceContentRevision("truncated"),
      succeed: vi.fn(),
      fail: vi.fn()
    };
    await coordinator.save("repaired", completion);
    expect(writeWritingContext).toHaveBeenCalledWith({
      bookId: "book-1",
      content: "repaired"
    });
    expect(completion.succeed).toHaveBeenCalledOnce();
    expect(coordinator.content.value).toBe("repaired");
  } finally {
    scope.stop();
  }
});

it("immediately updates open context panels on renderer-committed notifications and reloads on fallback notifications", async () => {
  const scope = effectScope();
  const readWritingContext = vi
    .fn()
    .mockResolvedValueOnce({
      bookId: "book-1",
      workspaceType: "short" as const,
      content: "initial",
      truncated: false
    })
    .mockResolvedValueOnce({
      bookId: "book-1",
      workspaceType: "short" as const,
      content: "reloaded after undo",
      truncated: false
    });
  const coordinator = scope.run(() =>
    useWritingContextCoordinator({
      bookId: ref("book-1"),
      api: () =>
        ({
          readWritingContext,
          writeWritingContext: vi.fn()
        }) as unknown as DeepWriteApi["catalog"],
      notifications: { success: vi.fn(), error: vi.fn() }
    })
  )!;
  try {
    await vi.waitFor(() => expect(coordinator.content.value).toBe("initial"));
    notifyWritingContextUpdated("book-1", "agent updated live");
    expect(coordinator.content.value).toBe("agent updated live");
    expect(readWritingContext).toHaveBeenCalledTimes(1);

    notifyWritingContextUpdated("book-1");
    await vi.waitFor(() =>
      expect(coordinator.content.value).toBe("reloaded after undo")
    );
    expect(readWritingContext).toHaveBeenCalledTimes(2);
  } finally {
    scope.stop();
  }
});

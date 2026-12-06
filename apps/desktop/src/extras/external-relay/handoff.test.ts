import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import {
  adoptConnector,
  listenForSuccessor,
  type PrivateChannel,
  type RestartPermit
} from "./handoff";
import { deferred } from "./ipc";

it("allows one successor for the approved device, trace and nonce", async () => {
  const permit: RestartPermit = {
    secret: randomBytes(32).toString("hex"),
    traceId: "trace",
    grantId: "grant",
    grantVersion: 1,
    epoch: "current",
    deviceId: "device",
    previousPid: process.pid + 1,
    deadline: Date.now() + 5000
  };
  const fromChild = deferred<unknown>(),
    fromMain = deferred<unknown>();
  const listener = await listenForSuccessor(permit, {
    attach(channel) {
      channel.send("child-ready");
    },
    receive: fromMain.resolve,
    disconnected() {}
  });
  let peer: PrivateChannel | undefined;
  const events = {
    attach(channel: PrivateChannel) {
      peer = channel;
      channel.send("successor-ready");
    },
    receive: fromChild.resolve,
    disconnected() {}
  };
  try {
    await expect(
      adoptConnector({ ...permit, secret: "wrong" }, listener.endpoint, events)
    ).rejects.toThrow();
    await expect(
      adoptConnector(
        { ...permit, traceId: "another" },
        listener.endpoint,
        events
      )
    ).rejects.toThrow();
    await expect(
      adoptConnector(
        { ...permit, deadline: Date.now() - 1 },
        listener.endpoint,
        events
      )
    ).rejects.toThrow();
    await expect(
      adoptConnector(
        { ...permit, previousPid: process.pid },
        listener.endpoint,
        events
      )
    ).rejects.toThrow();
    await adoptConnector(permit, listener.endpoint, events);
    expect(await fromMain.promise).toBe("successor-ready");
    expect(await fromChild.promise).toBe("child-ready");
    await expect(
      adoptConnector(permit, listener.endpoint, events)
    ).rejects.toThrow();
  } finally {
    peer?.close();
    listener.close();
  }
});

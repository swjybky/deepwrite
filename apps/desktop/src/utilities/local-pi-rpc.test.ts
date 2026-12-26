import { readFile, rm } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalSdkContext } from "./local-agent-sdk";
import { piFrames, withPiRpc } from "./local-pi-rpc";
import { piFixture } from "./local-pi-rpc.test-support";

let ctx: LocalSdkContext;
let cancel: AbortController;
beforeEach(async () => {
  cancel = new AbortController();
  ctx = await piFixture(cancel.signal);
});
afterEach(async () => {
  cancel.abort();
  await rm(ctx.tmp, { recursive: true, force: true, maxRetries: 3 });
});
it("frames fragmented UTF-8 by LF only, including Unicode prose separators and CRLF", () => {
  const data = [
    { type: "message_update", delta: "门外\u2028🌧\u2029微光\r下一行" },
    { type: "agent_settled" }
  ];
  const receive = vi.fn();
  const parse = piFrames(receive);
  const wire = Buffer.from(
    data.map((item) => JSON.stringify(item)).join("\r\n\n") + "\n"
  );
  for (const byte of wire) parse(Buffer.from([byte]));
  expect(receive.mock.calls).toEqual(data.map((frame) => [frame]));
  parse(wire);
  expect(receive).toHaveBeenCalledTimes(4);
  expect(() => parse(Buffer.from("[]\n"))).toThrow();
});

it("associates out-of-order responses with their request ids and cancels unhandled terminal questions", async () => {
  ctx.env.SCENARIO = "ui";
  await withPiRpc(ctx, [], async (rpc) => {
    expect(
      await Promise.all([rpc.request("first"), rpc.request("second")])
    ).toEqual([{ order: 1 }, { order: 2 }]);
    const seen: string[] = [];
    await rpc.prompt("test", (frame) => seen.push(String(frame.type)));
    expect(seen).toEqual(["agent_settled"]);
  });
  expect(await readFile(ctx.env.TRACE!, "utf8")).toContain(
    "extension_ui_response"
  );
});

it("clears queued prompts and aborts an in-flight turn before closing stdin", async () => {
  ctx.env.SCENARIO = "hold";
  const run = withPiRpc(ctx, [], (rpc) =>
    rpc.prompt("start", (event) => {
      if (event.type === "agent_start") cancel.abort();
    })
  );
  await expect(run).rejects.toThrow("interrupted");
  expect(await readFile(ctx.env.TRACE!, "utf8")).toBe(
    "prompt\nclear_queue\nabort\n"
  );
});

it.each(["quit", "broken", "rejected"])(
  "fails closed for %s without surfacing CLI payloads",
  async (type) => {
    await expect(
      withPiRpc(ctx, [], (rpc) => rpc.request(type))
    ).rejects.toThrow(/^Pi (RPC interrupted|rejected the request)\.$/u);
  }
);

it("does not start a process when already aborted", async () => {
  cancel.abort();
  await expect(
    withPiRpc(ctx, [], (rpc) => rpc.request("first"))
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(readFile(ctx.env.TRACE!)).rejects.toMatchObject({
    code: "ENOENT"
  });
});

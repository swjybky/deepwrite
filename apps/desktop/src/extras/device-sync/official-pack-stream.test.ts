import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeCtrlFrame,
  decodePackStream,
  encodeCtrlFrame,
  encodePackStream,
  sha256Hex
} from "./official-pack-stream";

const VECTORS_PATH = resolve(
  process.cwd(),
  "../deepwritemcpremote/protocol/sync-v1/vectors.json"
);

describe("official sync dw-sync.v1 codec", () => {
  it("round-trips control frames and pack-stream-v1 entries", () => {
    const encoded = encodeCtrlFrame({
      v: 1,
      type: "SYNC_NOTIFY",
      origin_device_id: "dev-1",
      sequence: 5,
      has_changes: true,
      trigger: "auto",
      no_push_back: true
    });
    expect(decodeCtrlFrame(encoded).type).toBe("SYNC_NOTIFY");

    const text = "长篇小说第一章正文".repeat(20);
    const hash = sha256Hex(text);
    const stream = encodePackStream([{ hash, content: text }], true);
    const decoded = decodePackStream(stream);
    expect(decoded).toEqual([{ hash, content: text }]);
  });

  it("matches shared protocol/sync-v1/vectors.json when present", () => {
    if (!existsSync(VECTORS_PATH)) return;
    const vf = JSON.parse(readFileSync(VECTORS_PATH, "utf8")) as {
      ctrlValid: { name: string; raw: string }[];
      ctrlInvalid: { name: string; raw: string; error: string }[];
      packValid: {
        name: string;
        wireBase64: string;
        expected: { hash: string; rawBase64: string }[];
      }[];
      packInvalid: { name: string; wireBase64: string; error: string }[];
    };
    for (const v of vf.ctrlValid) {
      expect(() => decodeCtrlFrame(v.raw)).not.toThrow();
    }
    for (const v of vf.ctrlInvalid) {
      expect(() => decodeCtrlFrame(v.raw)).toThrow(v.error);
    }
    for (const v of vf.packValid) {
      const got = decodePackStream(Buffer.from(v.wireBase64, "base64"));
      expect(got).toEqual(
        v.expected.map((e) => ({
          hash: e.hash,
          content: Buffer.from(e.rawBase64, "base64").toString("utf8")
        }))
      );
    }
    for (const v of vf.packInvalid) {
      expect(() =>
        decodePackStream(Buffer.from(v.wireBase64, "base64"))
      ).toThrow(v.error);
    }
  });
});

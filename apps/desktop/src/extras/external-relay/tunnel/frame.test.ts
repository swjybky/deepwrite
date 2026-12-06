import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import bundled from "./protocol-v1/vectors.json";
import {
  decodeFrame,
  encodeFrame,
  FrameSequence,
  tunnelErrors,
  type HeaderOf,
  type TunnelHeader
} from "./frame";

const upstream = new URL(
  "../../../../../../../deepwritemcpremote/protocol/v1/",
  import.meta.url
);
function releaseFile<T>(name: string, bundledValue: T): T {
  const file = new URL(name, upstream);
  if (!existsSync(file)) return bundledValue;
  const contents = readFileSync(file, "utf8");
  if (
    contents !==
    readFileSync(new URL("./protocol-v1/" + name, import.meta.url), "utf8")
  )
    throw Error("Protocol snapshot differs from relay: " + name);
  return JSON.parse(contents) as T;
}
const vectors = releaseFile("vectors.json", bundled);
it("uses the relay's HTTP and RPC error profile", () => {
  expect(tunnelErrors).toEqual(releaseFile("errors.json", tunnelErrors));
});
it.each(vectors.valid)(
  "$name encodes and decodes the relay bytes",
  (sample) => {
    const packet = Buffer.from(sample.wireBase64, "base64");
    const body = Buffer.from(sample.bodyBase64, "base64");
    expect(decodeFrame(packet)).toEqual({ header: sample.header, body });
    expect(encodeFrame(sample.header as TunnelHeader, body)).toEqual(packet);
  }
);
it.each(vectors.invalid)("$name rejects the malformed envelope", (sample) => {
  expect(() => decodeFrame(Buffer.from(sample.wireBase64, "base64"))).toThrow(
    sample.error
  );
});
it.each(vectors.stateErrors)("$name rejects the last frame", (sample) => {
  const state = new FrameSequence("response");
  const sequence = sample.sequence.map(
    (name) =>
      vectors.valid.find((v) => v.name === name)!.header as HeaderOf<
        "DATA" | "HEAD" | "END"
      >
  );
  for (const head of sequence.slice(0, -1)) state.accept(head);
  expect(() => state.accept(sequence.at(-1)!)).toThrow(sample.error);
});
it("rejects escaped duplicate names before schema validation", () => {
  const json = Buffer.from(
    '{"v":1,"type":"PING","epoch":"old","\\u0065poch":"new","nonce":"n"}'
  );
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  expect(() => decodeFrame(Buffer.concat([length, json]))).toThrow(
    "INVALID_FRAME"
  );
});

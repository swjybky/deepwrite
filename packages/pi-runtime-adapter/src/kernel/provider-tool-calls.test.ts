import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { ProviderToolCalls } from "./provider-tool-calls";

function trace(events: unknown[], ids = ["a"]) {
  const stream = new ProviderToolCalls();
  for (const event of events) stream.observe(event);
  return stream.finish(
    fauxAssistantMessage(ids.map((id) => fauxToolCall("read", {}, { id }))),
    "turn-1"
  );
}

describe("provider tool argument capture", () => {
  it("keeps interleaved calls separate even if a delta only identifies the call by id", () => {
    const chunk = (...calls: object[]) => ({
      choices: [{ delta: { tool_calls: calls } }]
    });
    const calls = trace(
      [
        chunk(
          { index: 3, id: "a", function: { arguments: "{" } },
          { index: 1, id: "b", function: { arguments: '{"id":' } }
        ),
        chunk({ index: 1, function: { arguments: '"b"}' } }),
        chunk({ id: "a", function: { arguments: "}" } })
      ],
      ["a", "b"]
    );
    expect(calls.get("a")?.argumentDeltas).toEqual(["{", "}"]);
    expect(calls.get("b")?.argumentDeltas).toEqual(['{"id":', '"b"}']);
  });

  it("keeps the Responses final snapshot separate from the original deltas", () => {
    const calls = trace([
      {
        type: "response.function_call_arguments.delta",
        output_index: 1,
        delta: '{"x":'
      },
      {
        type: "response.function_call_arguments.done",
        output_index: 1,
        arguments: '{"y":2}'
      }
    ]);
    expect(calls.get("a")).toMatchObject({
      argumentDeltas: ['{"x":'],
      finalArguments: '{"y":2}'
    });
  });

  it("records Anthropic JSON deltas and Google object inputs, not surrounding text", () => {
    expect(
      trace([
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "skip" }
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: "{}" }
        }
      ]).get("a")?.argumentDeltas
    ).toEqual(["{}"]);
    const parts = [{ text: "skip" }, { functionCall: { args: { id: "x" } } }];
    expect(
      trace([{ candidates: [{ content: { parts } }] }]).get("a")
    ).toMatchObject({
      argumentDeltas: [],
      finalArguments: '{"id":"x"}'
    });
  });

  it("marks a limited capture rather than presenting a partial trace as complete", () => {
    const delta = (value: string) => ({
      type: "response.function_call_arguments.delta",
      output_index: 0,
      delta: value
    });
    const calls = trace([delta("{"), delta("x".repeat(130_000)), delta("}")]);
    expect(calls.get("a")).toMatchObject({
      argumentDeltas: ["{"],
      captureTruncated: true
    });
  });
});

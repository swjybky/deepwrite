import type { AgentToolProviderCall } from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import type { AssistantMessage } from "@earendil-works/pi-ai";

// Bound the extra diagnostic copy, never the arguments used for execution.
const MAX_CHARS = 128_000;
const MAX_DELTAS = 16_384;

type Fragments = Pick<
  AgentToolProviderCall,
  "argumentDeltas" | "finalArguments" | "captureTruncated"
>;

/** One provider response. Only retain tool fields, never the full provider event. */
export class ProviderToolCalls {
  private readonly slots: Fragments[] = [];
  private readonly byKey = new Map<number | string, Fragments>();
  private remaining = MAX_CHARS;
  private deltas = 0;

  private record(
    index: unknown,
    value: unknown,
    snapshot = false,
    id?: string
  ): void {
    // Completions can identify the same call by index, id, or both.
    let slot = typeof index === "number" ? this.byKey.get(index) : undefined;
    if (!slot && id) slot = this.byKey.get(id);
    if (!slot) {
      slot = { argumentDeltas: [] };
      this.slots.push(slot);
    }
    if (typeof index === "number") this.byKey.set(index, slot);
    if (id) this.byKey.set(id, slot);
    if (typeof value !== "string" || slot.captureTruncated) return;
    if (snapshot && slot.finalArguments === value) return;
    if (
      value.length > this.remaining ||
      (!snapshot && this.deltas >= MAX_DELTAS)
    ) {
      slot.captureTruncated = true;
      return;
    }
    this.remaining -= value.length;
    if (snapshot) slot.finalArguments = value;
    else {
      this.deltas++;
      slot.argumentDeltas.push(value);
    }
  }

  observe(event: unknown): void {
    if (!isRecord(event)) return;
    const choice = Array.isArray(event.choices) ? event.choices[0] : undefined;
    const calls = choice?.delta?.tool_calls;
    if (Array.isArray(calls)) {
      for (const call of calls) {
        if (isRecord(call)) {
          this.record(
            call.index,
            isRecord(call.function) ? call.function.arguments : undefined,
            false,
            typeof call.id === "string" ? call.id : undefined
          );
        }
      }
    } else if (event.type === "response.function_call_arguments.delta") {
      this.record(event.output_index, event.delta);
    } else if (event.type === "response.function_call_arguments.done") {
      this.record(event.output_index, event.arguments, true);
    } else if (
      (event.type === "response.output_item.added" ||
        event.type === "response.output_item.done") &&
      isRecord(event.item) &&
      event.item.type === "function_call"
    ) {
      this.record(event.output_index, event.item.arguments || undefined, true);
    } else if (
      event.type === "content_block_start" &&
      isRecord(event.content_block) &&
      event.content_block.type === "tool_use"
    ) {
      const input = event.content_block.input;
      this.record(
        event.index,
        isRecord(input) && Object.keys(input).length
          ? JSON.stringify(input)
          : undefined,
        true
      );
    } else if (
      event.type === "content_block_delta" &&
      isRecord(event.delta) &&
      event.delta.type === "input_json_delta"
    ) {
      this.record(event.index, event.delta.partial_json);
    } else if (Array.isArray(event.candidates)) {
      const parts = event.candidates[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (part?.functionCall)
            this.record(
              this.slots.length,
              JSON.stringify(part.functionCall.args),
              true
            );
        }
      }
    }
  }

  finish(
    message: AssistantMessage,
    turnId: string
  ): Map<string, AgentToolProviderCall> {
    // Pi creates blocks in first-seen order, not necessarily numeric index order.
    const fragments = this.slots.values();
    const calls = new Map<string, AgentToolProviderCall>();
    for (const block of message.content) {
      if (block.type !== "toolCall") continue;
      calls.set(block.id, {
        turnId,
        api: message.api,
        stopReason: message.stopReason,
        ...(message.rawStopReason
          ? { rawStopReason: message.rawStopReason }
          : {}),
        ...(fragments.next().value ?? { argumentDeltas: [] })
      });
    }
    return calls;
  }
}

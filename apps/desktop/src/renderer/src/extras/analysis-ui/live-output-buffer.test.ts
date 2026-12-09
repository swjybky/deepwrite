import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveOutputBuffer } from "./live-output-buffer";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createLiveOutputBuffer", () => {
  it("coalesces multiple deltas into a single animation-frame update and enforces tail limit", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      })
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const liveOutput = ref("");
    const buffer = createLiveOutputBuffer(liveOutput, 10);

    buffer.append("1234");
    buffer.append("5678");
    buffer.append("90ab");
    expect(liveOutput.value).toBe("");
    expect(rafCallbacks).toHaveLength(1);
    expect(buffer.current()).toBe("34567890ab");

    rafCallbacks[0]!(16);
    expect(liveOutput.value).toBe("34567890ab");

    buffer.append("cd");
    buffer.flush();
    expect(liveOutput.value).toBe("567890abcd");

    buffer.clear();
    expect(liveOutput.value).toBe("");
    buffer.dispose();
  });
});

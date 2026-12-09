import type { Ref } from "vue";

export interface LiveOutputBuffer {
  append(delta: string): void;
  set(value: string): void;
  flush(): void;
  clear(): void;
  current(): string;
  dispose(): void;
}

/** Coalesces high-frequency analysis deltas to one reactive update per frame. */
export function createLiveOutputBuffer(
  target: Ref<string>,
  maxLength = 200_000
): LiveOutputBuffer {
  let raw = target.value;
  let dirty = false;
  let frameId: number | undefined;
  let timerId: ReturnType<typeof setTimeout> | undefined;

  function cancelScheduled(): void {
    if (frameId !== undefined) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      frameId = undefined;
    }
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
  }

  function flush(): void {
    cancelScheduled();
    if (!dirty) return;
    dirty = false;
    if (raw.length > maxLength) {
      raw = raw.slice(-maxLength);
    }
    target.value = raw;
  }

  function schedule(): void {
    if (frameId !== undefined || timerId !== undefined) return;
    if (typeof requestAnimationFrame === "function") {
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        flush();
      });
    } else {
      timerId = setTimeout(() => {
        timerId = undefined;
        flush();
      }, 16);
    }
  }

  return {
    append(delta: string): void {
      if (!delta) return;
      raw += delta;
      if (raw.length > maxLength + 32_768) {
        raw = raw.slice(-maxLength);
      }
      dirty = true;
      schedule();
    },
    set(value: string): void {
      cancelScheduled();
      raw = value.length > maxLength ? value.slice(-maxLength) : value;
      dirty = false;
      target.value = raw;
    },
    flush,
    clear(): void {
      cancelScheduled();
      raw = "";
      dirty = false;
      target.value = "";
    },
    current(): string {
      return raw.length > maxLength ? raw.slice(-maxLength) : raw;
    },
    dispose(): void {
      cancelScheduled();
    }
  };
}

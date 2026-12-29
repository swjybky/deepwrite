import { computed, ref, watch, type ComputedRef } from "vue";
import type { TextSelectionRange } from "../utils/boundedTextHistory";
import {
  nextFollowMode,
  readingScrollTarget,
  type FollowMode
} from "../utils/readAloud";
import { richMarkdownEditorAt } from "../utils/richMarkdownBridge";

export function useReadAloudFollow(
  getEditor: (() => HTMLElement | null) | undefined,
  paragraph: ComputedRef<TextSelectionRange | undefined>
) {
  const mode = ref<FollowMode>("following");
  const editor = computed(() => (paragraph.value ? getEditor?.() : null));
  const preview = computed(() => {
    const element = editor.value;
    if (element && !(element instanceof HTMLTextAreaElement))
      return richMarkdownEditorAt(element);
    return undefined;
  });
  const followPaused = computed(() => mode.value === "manual");

  watch(
    editor,
    (element, _, cleanup) => {
      if (!element) {
        mode.value = "following";
        return;
      }
      const interrupt = () => {
        if (element.scrollHeight <= element.clientHeight) return;
        if (mode.value === "scrolling") {
          element.scrollTo({ top: element.scrollTop, behavior: "instant" });
        }
        mode.value = nextFollowMode(mode.value, "user");
      };
      element.classList.add("is-reading-aloud");
      const controller = new AbortController();
      const options = { passive: true, signal: controller.signal };
      element.addEventListener(
        "wheel",
        (event) => {
          if (event.deltaY && !event.ctrlKey) interrupt();
        },
        options
      );
      element.addEventListener("touchmove", interrupt, options);
      element.addEventListener(
        "pointerdown",
        (event) => {
          if (
            event.clientX >=
            element.getBoundingClientRect().left + element.clientWidth
          )
            interrupt();
        },
        options
      );
      element.addEventListener(
        "keydown",
        (event) => {
          if (
            [
              "ArrowUp",
              "ArrowDown",
              "PageUp",
              "PageDown",
              "Home",
              "End"
            ].includes(event.key)
          )
            interrupt();
        },
        options
      );
      // Switching edit/preview restores its saved scrollTop on the next Vue tick.
      // Listen after that restoration, before the first follow animation.
      const ready = requestAnimationFrame(() => {
        element.addEventListener(
          "scroll",
          () => {
            mode.value = nextFollowMode(mode.value, "scroll");
          },
          options
        );
      });
      element.addEventListener(
        "scrollend",
        () => {
          mode.value = nextFollowMode(mode.value, "scrollend");
        },
        options
      );
      cleanup(() => {
        cancelAnimationFrame(ready);
        controller.abort();
        element.classList.remove("is-reading-aloud");
        if (mode.value === "scrolling") {
          element.scrollTo({ top: element.scrollTop, behavior: "instant" });
          mode.value = "following";
        }
      });
    },
    { flush: "post" }
  );

  watch(
    [editor, paragraph, followPaused, preview],
    ([element, current, paused, bridge], _, cleanup) => {
      if (!element || !current) return;
      const range = bridge?.textRange?.(current.start, current.end);
      if (range) {
        CSS.highlights.set("read-aloud", new Highlight(range));
        cleanup(() => CSS.highlights.delete("read-aloud"));
      }
      if (paused) return;
      const frame = requestAnimationFrame(() => {
        // Reuse the laid-out textarea mirror, including soft wraps and zoom.
        const anchor =
          range ?? element.parentElement?.querySelector(".editor-reading-mark");
        if (!anchor) return;
        const rect = anchor.getBoundingClientRect();
        const top =
          rect.top - element.getBoundingClientRect().top + element.scrollTop;
        const target = readingScrollTarget(element, top, top + rect.height);
        if (target === undefined || Math.abs(target - element.scrollTop) < 1)
          return;
        mode.value = nextFollowMode(mode.value, "follow");
        element.scrollTo({ top: target, behavior: "smooth" });
      });
      cleanup(() => cancelAnimationFrame(frame));
    },
    { flush: "post" }
  );

  return {
    followPaused,
    resumeFollowing() {
      mode.value = nextFollowMode(mode.value, "resume");
    }
  };
}

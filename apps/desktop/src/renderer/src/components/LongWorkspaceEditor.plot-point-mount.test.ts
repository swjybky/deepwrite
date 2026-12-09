import { createPinia } from "pinia";
import {
  createRenderer,
  defineComponent,
  h,
  nextTick,
  ssrContextKey,
  type App,
  type Component
} from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLongPlotPointVolumeSelection } from "../types/longWorkspace";
import { longWorkspaceScaleFixture } from "../utils/longWorkspaceScale.test-support";
import LongWorkspaceEditor from "./LongWorkspaceEditor.vue";

const renderer = createRenderer({
  patchProp: () => {},
  insert: () => {},
  remove: () => {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  parentNode: () => null,
  nextSibling: () => null
});

let app: App | undefined;

afterEach(() => {
  app?.unmount();
  app = undefined;
  vi.unstubAllGlobals();
});

describe("long editor plot point initial mount", () => {
  it("mounts the selected plot point and saves its edited summary", async () => {
    const { book, index } = longWorkspaceScaleFixture(0);
    const selection = createLongPlotPointVolumeSelection(
      book,
      index,
      "volume_one",
      "arc_one"
    );
    expect(selection?.plotPointId).toBe("arc_one");

    vi.stubGlobal("window", {
      deepwrite: { long: {} },
      localStorage: {
        getItem: () => null,
        removeItem: () => {},
        setItem: () => {}
      },
      addEventListener: () => {},
      removeEventListener: () => {}
    });
    vi.stubGlobal("document", {
      documentElement: { classList: { remove: () => {} } }
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        disconnect() {}
      }
    );

    const savePlotPointContent = vi.fn(
      (
        _update: { plotPointId: string; field: string; content: string },
        complete: (succeeded: boolean) => void
      ) => complete(true)
    );
    const editor = { ...LongWorkspaceEditor, render: () => null } as Component;
    app = renderer.createApp(
      defineComponent({
        setup: () => () =>
          h(editor, {
            bookId: book.id,
            selection,
            workspaceIndex: index,
            defaultViewMode: "edit",
            autoSaveEnabled: false,
            onSavePlotPointContent: savePlotPointContent
          })
      })
    );
    app.use(createPinia());
    app.provide(ssrContextKey, {});
    app.mount({});
    await nextTick();

    const component = app._instance!.subTree.component as unknown as {
      setupState: { updateVisibleContent: (content: string) => void };
      exposed: { saveAllChanges: () => Promise<boolean> };
    };
    component.setupState.updateVisibleContent("更新后的剧情点概要");
    await expect(component.exposed.saveAllChanges()).resolves.toBe(true);
    expect(savePlotPointContent).toHaveBeenCalledOnce();
    expect(savePlotPointContent.mock.calls[0]![0]).toEqual({
      plotPointId: "arc_one",
      field: "summary",
      content: "更新后的剧情点概要"
    });
  });
});

// @vitest-environment deepwrite-renderer
import type { WorkspacePaneLayout } from "@deepwrite/contracts";
import { computed, createRenderer, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  workspacePaneLayoutControlKey,
  type WorkspacePaneLayoutControl
} from "../composables/workspacePaneLayoutControl";
import { i18n } from "../i18n";
import WorkspacePaneLayoutToggle from "./WorkspacePaneLayoutToggle.vue";

class FakeNode {
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  props: Record<string, unknown> = {};
  text = "";
  tagName: string;

  constructor(tagName = "#node") {
    this.tagName = tagName;
  }
}

function detach(child: FakeNode | null): void {
  if (!child) return;
  const parent = child.parent;
  if (parent) {
    const index = parent.children.indexOf(child);
    if (index >= 0) parent.children.splice(index, 1);
  }
  child.parent = null;
}

const cleanups: (() => void)[] = [];
const originalLocale = i18n.global.locale.value;

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  i18n.global.locale.value = originalLocale;
});

function createTestRenderer() {
  return createRenderer<FakeNode, FakeNode>({
    patchProp: (element, key, _previous, value) => {
      element.props[key] = value;
    },
    insert: (child, parent, anchor) => {
      detach(child);
      const index = anchor ? parent.children.indexOf(anchor) : -1;
      parent.children.splice(
        index < 0 ? parent.children.length : index,
        0,
        child
      );
      child.parent = parent;
    },
    remove: detach,
    createElement: (type) => new FakeNode(type),
    createText: (text) => {
      const node = new FakeNode("#text");
      node.text = text;
      return node;
    },
    createComment: () => new FakeNode("#comment"),
    setText: (node, text) => {
      node.text = text;
    },
    setElementText: (node, text) => {
      node.children = [];
      node.text = text;
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => {
      const siblings = node.parent?.children ?? [];
      return siblings[siblings.indexOf(node) + 1] ?? null;
    },
    insertStaticContent: (content, parent, anchor) => {
      const node = new FakeNode("#static");
      node.text = content;
      const index = anchor ? parent.children.indexOf(anchor) : -1;
      parent.children.splice(
        index < 0 ? parent.children.length : index,
        0,
        node
      );
      node.parent = parent;
      return [node, node];
    }
  });
}

function findNode(
  root: FakeNode,
  predicate: (node: FakeNode) => boolean
): FakeNode | undefined {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const match = findNode(child, predicate);
    if (match) return match;
  }
  return undefined;
}

function findAllNodes(
  root: FakeNode,
  predicate: (node: FakeNode) => boolean
): FakeNode[] {
  const matches: FakeNode[] = [];
  if (predicate(root)) matches.push(root);
  for (const child of root.children) {
    matches.push(...findAllNodes(child, predicate));
  }
  return matches;
}

function clickNode(node: FakeNode): void {
  const onClick = node.props.onClick as ((event?: unknown) => void) | undefined;
  onClick?.({});
}

function mountToggle(control?: WorkspacePaneLayoutControl) {
  const renderer = createTestRenderer();
  const root = new FakeNode("div");
  const app = renderer.createApp({
    render: () => h(WorkspacePaneLayoutToggle)
  });
  if (control) {
    app.provide(workspacePaneLayoutControlKey, control);
  }
  app.mount(root);
  cleanups.push(() => app.unmount());
  return { root };
}

describe("WorkspacePaneLayoutToggle", () => {
  it("renders nothing when no layout control provider is present", async () => {
    const { root } = mountToggle();
    await nextTick();
    expect(
      findNode(
        root,
        (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
      )
    ).toBeUndefined();
  });

  it("renders a single localized toggle button with current layout icon and next-action label", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const { root } = mountToggle({
      layout: computed(() => layout.value),
      setLayout: (next) => {
        layout.value = next;
      }
    });
    await nextTick();

    const buttons = findAllNodes(root, (node) => node.tagName === "button");
    expect(buttons).toHaveLength(1);

    const button = buttons[0]!;
    expect(button.props["data-testid"]).toBe("workspace-pane-layout-toggle");
    expect(button.props["data-layout"]).toBe("agent-editor");
    expect(button.props["aria-label"]).toBe(
      "切换页面布局为：目录｜文本内容｜智能体"
    );
    expect(button.props.title).toBe("切换页面布局为：目录｜文本内容｜智能体");

    const rects = findAllNodes(button, (node) => node.tagName === "rect");
    expect(rects.some((node) => node.props.x === "9.9")).toBe(true);

    i18n.global.locale.value = "en-US";
    await nextTick();
    expect(button.props["aria-label"]).toBe(
      "Switch page layout to: Contents · Text · Agent"
    );
    expect(button.props.title).toBe(
      "Switch page layout to: Contents · Text · Agent"
    );
  });

  it("toggles layout on click and stays synced with external changes", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const setLayout = vi.fn((next: WorkspacePaneLayout) => {
      layout.value = next;
    });
    const { root } = mountToggle({
      layout: computed(() => layout.value),
      setLayout
    });
    await nextTick();

    const button = findNode(
      root,
      (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
    )!;

    clickNode(button);
    await nextTick();
    expect(setLayout).toHaveBeenCalledTimes(1);
    expect(setLayout).toHaveBeenCalledWith("editor-agent");
    expect(button.props["data-layout"]).toBe("editor-agent");
    expect(button.props["aria-label"]).toBe(
      "切换页面布局为：目录｜智能体｜文本内容"
    );
    expect(button.props.title).toBe("切换页面布局为：目录｜智能体｜文本内容");
    expect(
      findAllNodes(button, (node) => node.tagName === "rect").some(
        (node) => node.props.x === "15.1"
      )
    ).toBe(true);

    clickNode(button);
    await nextTick();
    expect(setLayout).toHaveBeenCalledTimes(2);
    expect(setLayout).toHaveBeenLastCalledWith("agent-editor");
    expect(button.props["data-layout"]).toBe("agent-editor");

    layout.value = "editor-agent";
    await nextTick();
    expect(button.props["data-layout"]).toBe("editor-agent");
    expect(button.props["aria-label"]).toBe(
      "切换页面布局为：目录｜智能体｜文本内容"
    );
    expect(
      findAllNodes(button, (node) => node.tagName === "rect").some(
        (node) => node.props.x === "15.1"
      )
    ).toBe(true);
  });
});

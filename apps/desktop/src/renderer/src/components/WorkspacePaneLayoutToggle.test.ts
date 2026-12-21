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

  it("renders two localized direct-switch icon buttons with active state and tooltips", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const { root } = mountToggle({
      layout: computed(() => layout.value),
      setLayout: (next) => {
        layout.value = next;
      }
    });
    await nextTick();

    const group = findNode(
      root,
      (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
    )!;
    expect(group).toBeDefined();
    expect(group.props.role).toBe("group");
    expect(group.props["aria-label"]).toBe("选择创作空间页面布局");

    const buttons = findAllNodes(
      group,
      (node) =>
        node.tagName === "button" && Boolean(node.props["data-layout-option"])
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.props["data-layout-option"]).toBe("agent-editor");
    expect(buttons[0]?.props["aria-label"]).toBe("目录｜智能体｜文本内容");
    expect(buttons[0]?.props.title).toBe("页面布局：目录｜智能体｜文本内容");
    expect(buttons[0]?.props["aria-pressed"]).toBe(true);
    expect(buttons[1]?.props["data-layout-option"]).toBe("editor-agent");
    expect(buttons[1]?.props["aria-label"]).toBe("目录｜文本内容｜智能体");
    expect(buttons[1]?.props.title).toBe("页面布局：目录｜文本内容｜智能体");
    expect(buttons[1]?.props["aria-pressed"]).toBe(false);

    i18n.global.locale.value = "en-US";
    await nextTick();
    expect(group.props["aria-label"]).toBe("Choose workspace layout");
    expect(buttons[0]?.props["aria-label"]).toBe("Contents · Agent · Text");
    expect(buttons[0]?.props.title).toBe(
      "Page layout: Contents · Agent · Text"
    );
    expect(buttons[1]?.props["aria-label"]).toBe("Contents · Text · Agent");
    expect(buttons[1]?.props.title).toBe(
      "Page layout: Contents · Text · Agent"
    );
  });

  it("switches layout directly on click and stays synced with external changes", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const setLayout = vi.fn((next: WorkspacePaneLayout) => {
      layout.value = next;
    });
    const { root } = mountToggle({
      layout: computed(() => layout.value),
      setLayout
    });
    await nextTick();

    const agentFirstButton = findNode(
      root,
      (node) => node.props["data-layout-option"] === "agent-editor"
    )!;
    const editorFirstButton = findNode(
      root,
      (node) => node.props["data-layout-option"] === "editor-agent"
    )!;

    // Clicking the already active layout does not trigger redundant updates.
    clickNode(agentFirstButton);
    await nextTick();
    expect(setLayout).not.toHaveBeenCalled();

    // Clicking the other icon switches immediately.
    clickNode(editorFirstButton);
    await nextTick();
    expect(setLayout).toHaveBeenCalledTimes(1);
    expect(setLayout).toHaveBeenCalledWith("editor-agent");
    expect(agentFirstButton.props["aria-pressed"]).toBe(false);
    expect(editorFirstButton.props["aria-pressed"]).toBe(true);

    // External update from Settings -> General -> Page layout reflects immediately.
    layout.value = "agent-editor";
    await nextTick();
    expect(agentFirstButton.props["aria-pressed"]).toBe(true);
    expect(editorFirstButton.props["aria-pressed"]).toBe(false);
  });
});

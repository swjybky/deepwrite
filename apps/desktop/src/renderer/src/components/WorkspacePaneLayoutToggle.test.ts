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

class FakeNode extends EventTarget {
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  props: Record<string, unknown> = {};
  text = "";
  tagName: string;
  ownerDocument: { body: { offsetHeight: number } } = {
    body: { offsetHeight: 800 }
  };
  offsetWidth = 220;
  offsetHeight = 88;
  scrollHeight = 88;
  style: Record<string, unknown> = {};
  classList = {
    classes: new Set<string>(),
    add(...names: string[]) {
      for (const name of names) this.classes.add(name);
    },
    remove(...names: string[]) {
      for (const name of names) this.classes.delete(name);
    },
    contains(name: string) {
      return this.classes.has(name);
    }
  };
  focused = false;

  constructor(tagName = "#node") {
    super();
    this.tagName = tagName;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((child) => child.contains(other));
  }

  getBoundingClientRect() {
    return {
      top: 12,
      bottom: 44,
      left: 1180,
      right: 1212,
      width: 32,
      height: 32
    };
  }

  focus(): void {
    this.focused = true;
    activeElementRef.current = this;
  }

  get textContent(): string {
    if (this.children.length === 0) return this.text;
    return this.children.map((child) => child.textContent).join("");
  }
}

class FakeButtonElement extends FakeNode {
  constructor() {
    super("button");
  }
}

const activeElementRef: { current: FakeNode | null } = { current: null };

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
  activeElementRef.current = null;
  i18n.global.locale.value = originalLocale;
  vi.unstubAllGlobals();
});

function createTestHost() {
  const body = new FakeNode("body");
  const fakeDocument = Object.assign(new EventTarget(), {
    body,
    get activeElement() {
      return activeElementRef.current;
    }
  });
  const getComputedStyle = () => ({
    transitionDuration: "0s",
    transitionDelay: "0s",
    animationDuration: "0s",
    animationDelay: "0s",
    transitionProperty: "",
    animationName: ""
  });
  const requestAnimationFrame = (callback: (time: number) => void) => {
    callback(0);
    return 0;
  };
  const fakeWindow = Object.assign(new EventTarget(), {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle,
    requestAnimationFrame
  });

  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("HTMLButtonElement", FakeButtonElement);
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("getComputedStyle", getComputedStyle);
  vi.stubGlobal("requestAnimationFrame", requestAnimationFrame);

  const renderer = createRenderer<FakeNode, FakeNode>({
    patchProp: (element, key, _previous, value) => {
      element.props[key] = value;
      if (key === "style" && value && typeof value === "object") {
        element.style = { ...(value as Record<string, unknown>) };
      }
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
    createElement: (type) =>
      type === "button" ? new FakeButtonElement() : new FakeNode(type),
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
    querySelector: (selector) => (selector === "body" ? body : null)
  });

  return { body, fakeDocument, renderer };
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
  const { body, fakeDocument, renderer } = createTestHost();
  const root = new FakeNode("div");
  const app = renderer.createApp({
    render: () => h(WorkspacePaneLayoutToggle)
  });
  if (control) {
    app.provide(workspacePaneLayoutControlKey, control);
  }
  app.mount(root);
  cleanups.push(() => app.unmount());
  return { root, body, fakeDocument };
}

describe("WorkspacePaneLayoutToggle", () => {
  it("renders nothing when no layout control provider is present", async () => {
    const { root, body } = mountToggle();
    await nextTick();
    expect(
      findNode(
        root,
        (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
      )
    ).toBeUndefined();
    expect(
      findNode(
        body,
        (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
      )
    ).toBeUndefined();
  });

  it("renders localized trigger labels and opens the menu with the current layout checked", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const { root, body } = mountToggle({
      layout: computed(() => layout.value),
      setLayout: (next) => {
        layout.value = next;
      }
    });
    await nextTick();

    const trigger = findNode(
      root,
      (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
    )!;
    expect(trigger).toBeDefined();
    expect(trigger.props["aria-label"]).toBe("页面布局");
    expect(trigger.props.title).toBe("页面布局：目录｜智能体｜文本内容");
    expect(trigger.props["aria-expanded"]).toBe(false);

    clickNode(trigger);
    await nextTick();
    await nextTick();

    expect(trigger.props["aria-expanded"]).toBe(true);
    const menu = findNode(
      body,
      (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
    )!;
    expect(menu).toBeDefined();
    expect(menu.props.role).toBe("menu");
    expect(menu.props["aria-label"]).toBe("选择创作空间页面布局");

    const options = findAllNodes(
      menu,
      (node) => node.props.role === "menuitemradio"
    );
    expect(options).toHaveLength(2);
    expect(options.map((node) => node.textContent.trim())).toEqual([
      "目录｜智能体｜文本内容",
      "目录｜文本内容｜智能体"
    ]);
    expect(options[0]?.props["aria-checked"]).toBe(true);
    expect(options[1]?.props["aria-checked"]).toBe(false);

    i18n.global.locale.value = "en-US";
    await nextTick();
    expect(trigger.props["aria-label"]).toBe("Page layout");
    expect(trigger.props.title).toBe("Page layout: Contents · Agent · Text");
    expect(menu.props["aria-label"]).toBe("Choose workspace layout");
    expect(options.map((node) => node.textContent.trim())).toEqual([
      "Contents · Agent · Text",
      "Contents · Text · Agent"
    ]);
  });

  it("calls setLayout when selecting another option and stays in sync with external layout changes", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const setLayout = vi.fn((next: WorkspacePaneLayout) => {
      layout.value = next;
    });
    const { root, body } = mountToggle({
      layout: computed(() => layout.value),
      setLayout
    });
    await nextTick();

    const trigger = findNode(
      root,
      (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
    )!;
    clickNode(trigger);
    await nextTick();
    await nextTick();

    const editorFirstOption = findNode(
      body,
      (node) => node.props["data-layout-option"] === "editor-agent"
    )!;
    clickNode(editorFirstOption);
    await nextTick();

    expect(setLayout).toHaveBeenCalledTimes(1);
    expect(setLayout).toHaveBeenCalledWith("editor-agent");
    expect(trigger.props["aria-expanded"]).toBe(false);
    expect(
      findNode(
        body,
        (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
      )
    ).toBeUndefined();
    expect(trigger.props.title).toBe("页面布局：目录｜文本内容｜智能体");

    // Simulate external change from Settings -> General -> Page layout
    layout.value = "agent-editor";
    await nextTick();
    expect(trigger.props.title).toBe("页面布局：目录｜智能体｜文本内容");

    clickNode(trigger);
    await nextTick();
    await nextTick();
    const agentFirstOption = findNode(
      body,
      (node) => node.props["data-layout-option"] === "agent-editor"
    )!;
    const editorFirstAfterSync = findNode(
      body,
      (node) => node.props["data-layout-option"] === "editor-agent"
    )!;
    expect(agentFirstOption.props["aria-checked"]).toBe(true);
    expect(editorFirstAfterSync.props["aria-checked"]).toBe(false);
  });

  it("closes the menu on Escape and on outside pointerdown", async () => {
    const layout = ref<WorkspacePaneLayout>("agent-editor");
    const { root, body, fakeDocument } = mountToggle({
      layout: computed(() => layout.value),
      setLayout: (next) => {
        layout.value = next;
      }
    });
    await nextTick();

    const trigger = findNode(
      root,
      (node) => node.props["data-testid"] === "workspace-pane-layout-toggle"
    )!;

    // Close on Escape
    clickNode(trigger);
    await nextTick();
    await nextTick();
    const menu = findNode(
      body,
      (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
    )!;
    expect(menu).toBeDefined();

    const escapeEvent = {
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    (menu.props.onKeydown as (event: typeof escapeEvent) => void)(escapeEvent);
    await nextTick();
    await nextTick();

    expect(escapeEvent.preventDefault).toHaveBeenCalledOnce();
    expect(trigger.props["aria-expanded"]).toBe(false);
    expect(trigger.focused).toBe(true);
    expect(
      findNode(
        body,
        (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
      )
    ).toBeUndefined();

    // Close on outside pointerdown
    clickNode(trigger);
    await nextTick();
    await nextTick();
    expect(
      findNode(
        body,
        (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
      )
    ).toBeDefined();

    const outsideNode = new FakeNode("div");
    const pointerdownEvent = new Event("pointerdown");
    Object.defineProperty(pointerdownEvent, "target", {
      value: outsideNode
    });
    fakeDocument.dispatchEvent(pointerdownEvent);
    await nextTick();

    expect(trigger.props["aria-expanded"]).toBe(false);
    expect(
      findNode(
        body,
        (node) => node.props["data-testid"] === "workspace-pane-layout-menu"
      )
    ).toBeUndefined();
  });
});

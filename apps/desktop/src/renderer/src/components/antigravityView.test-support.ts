import { vi } from "vitest";
import {
  createRenderer,
  nextTick,
  ssrContextKey,
  type Plugin,
  type VNodeChild
} from "vue";

class TestNode {
  parent: TestNode | null = null;
  children: TestNode[] = [];
  text = "";
  value = "";
  attrs: Record<string, unknown> = {};
  focus = vi.fn();

  constructor(readonly tag: string) {}

  get content(): string {
    return this.text + this.children.map((child) => child.content).join("");
  }

  find(predicate: (node: TestNode) => boolean): TestNode | undefined {
    return predicate(this)
      ? this
      : this.children.map((child) => child.find(predicate)).find(Boolean);
  }

  button(text: string) {
    return this.find((node) => node.tag === "button" && node.content === text);
  }

  input(text: string) {
    this.value = text;
    (this.attrs.onInput as (event: unknown) => void)({ target: this });
  }

  click() {
    (this.attrs.onClick as () => void)();
  }
}

export function mountAntigravityView(
  render: () => VNodeChild,
  plugin?: Plugin
) {
  const body = new TestNode("body");
  const focusBefore = new TestNode("button");
  const root = new TestNode("root");
  vi.stubGlobal("HTMLElement", TestNode);
  vi.stubGlobal("document", {
    activeElement: focusBefore,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  });
  function detach(node: TestNode) {
    if (node.parent)
      node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = null;
  }
  const renderer = createRenderer<TestNode, TestNode>({
    createElement: (tag) => new TestNode(tag),
    createText: (text) => Object.assign(new TestNode("#text"), { text }),
    createComment: () => new TestNode("#comment"),
    setText: (node, text) => {
      node.text = text;
    },
    setElementText: (node, text) => {
      node.text = text;
    },
    patchProp: (node, key, _previous, value) => {
      node.attrs[key] = value;
      if (key === "value") node.value = String(value);
    },
    insert(node, parent, anchor) {
      detach(node);
      node.parent = parent;
      parent.children.splice(
        anchor ? parent.children.indexOf(anchor) : parent.children.length,
        0,
        node
      );
    },
    remove: detach,
    parentNode: (node) => node.parent,
    nextSibling: (node) =>
      node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    querySelector: () => body
  });
  const app = renderer.createApp({ render });
  if (plugin) app.use(plugin);
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(root);
  return { root, body, focusBefore, unmount: () => app.unmount() };
}

export async function settle() {
  await Promise.resolve();
  await nextTick();
}

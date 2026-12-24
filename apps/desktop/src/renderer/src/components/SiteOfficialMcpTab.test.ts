import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRenderer,
  h,
  nextTick,
  ssrContextKey,
  type VNodeChild
} from "vue";
import type {
  ExternalRelayOverview,
  OfficialMcpOverview
} from "@deepwrite/contracts/renderer";
import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import SiteOfficialMcpTab from "./SiteOfficialMcpTab.vue";
import {
  officialState,
  relayState
} from "../extras/external-control/relay-settings";

vi.mock("../extras/external-control/relay-settings", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../extras/external-control/relay-settings")
    >();
  return {
    ...actual,
    officialMcp: vi.fn(async () => actual.officialState.value),
    relaySettings: vi.fn(async () => actual.relayState.value)
  };
});

class TestNode {
  parent: TestNode | null = null;
  children: TestNode[] = [];
  text = "";
  value = "";
  attrs: Record<string, unknown> = {};
  addEventListener = vi.fn();
  removeEventListener = vi.fn();

  constructor(readonly tag: string) {}

  get content(): string {
    return this.text + this.children.map((child) => child.content).join("");
  }

  find(predicate: (node: TestNode) => boolean): TestNode | undefined {
    return predicate(this)
      ? this
      : this.children.map((child) => child.find(predicate)).find(Boolean);
  }

  button(text: string): TestNode | undefined {
    return this.find((node) => node.tag === "button" && node.content === text);
  }

  click(): void {
    (this.attrs.onClick as (() => void) | undefined)?.();
  }
}

function mountView(render: () => VNodeChild) {
  const root = new TestNode("root");
  function detach(node: TestNode) {
    if (node.parent) {
      node.parent.children.splice(node.parent.children.indexOf(node), 1);
    }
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
    querySelector: () => root
  });
  const app = renderer.createApp({ render });
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(root);
  return { root, unmount: () => app.unmount() };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await nextTick();
}

const Tab = Object.assign({}, SiteOfficialMcpTab, {
  render: compileClientRender(
    new URL("./SiteOfficialMcpTab.vue", import.meta.url)
  )
});

const cleanups: (() => void)[] = [];

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  officialState.value = null;
  relayState.value = null;
  vi.unstubAllGlobals();
});

function makeOfficialState(): OfficialMcpOverview {
  return {
    signedIn: true,
    hasSiteKey: true,
    available: true,
    price: "19",
    periodDays: 30,
    bound: true,
    mcpUrl: "https://mcp.example.test/mcp",
    subscription: {
      status: "active",
      expiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      activated: true,
      thisDevice: true
    }
  };
}

function makeRelayOverview(count: number): ExternalRelayOverview {
  const base = Date.parse("2026-12-23T12:00:00.000Z");
  return {
    enabled: true,
    paired: true,
    serviceUrl: "https://mcp.example.test",
    deviceId: "device-test",
    status: "online",
    mcpUrl: "https://mcp.example.test/mcp",
    runs: [],
    activity: Array.from({ length: count }, (_, index) => ({
      traceId: `trace-${index + 1}`,
      time: new Date(base - index * 60_000).toISOString(),
      tool: `tool_${String(index + 1).padStart(2, "0")}`,
      phase: "returned" as const
    }))
  };
}

function collectLogTools(node: TestNode): string[] {
  const tools: string[] = [];
  function walk(current: TestNode): void {
    if (current.attrs.class === "mcp-log") {
      const code = current.find((child) => child.tag === "code");
      if (code) tools.push(code.content);
      return;
    }
    for (const child of current.children) walk(child);
  }
  walk(node);
  return tools;
}

describe("SiteOfficialMcpTab recent remote operations", () => {
  it("renders latest 10 items by default and expands by 10 per click until exhausted", async () => {
    officialState.value = makeOfficialState();
    relayState.value = makeRelayOverview(25);

    const view = mountView(() => h(Tab, { tokenConfigured: true }));
    cleanups.push(view.unmount);
    await settle();

    expect(collectLogTools(view.root)).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => `tool_${String(i + 1).padStart(2, "0")}`
      )
    );
    const firstLoadMore = view.root.button("加载更多");
    expect(firstLoadMore).toBeDefined();

    firstLoadMore!.click();
    await settle();
    expect(collectLogTools(view.root)).toHaveLength(20);
    expect(collectLogTools(view.root)[19]).toBe("tool_20");
    const secondLoadMore = view.root.button("加载更多");
    expect(secondLoadMore).toBeDefined();

    secondLoadMore!.click();
    await settle();
    expect(collectLogTools(view.root)).toHaveLength(25);
    expect(collectLogTools(view.root)[24]).toBe("tool_25");
    expect(view.root.button("加载更多")).toBeUndefined();
  });

  it("hides load-more button when total operations are 10 or fewer", async () => {
    officialState.value = makeOfficialState();
    relayState.value = makeRelayOverview(10);

    const view = mountView(() => h(Tab, { tokenConfigured: true }));
    cleanups.push(view.unmount);
    await settle();

    expect(collectLogTools(view.root)).toHaveLength(10);
    expect(view.root.button("加载更多")).toBeUndefined();
  });
});

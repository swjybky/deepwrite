import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRenderer,
  defineComponent,
  h,
  nextTick,
  ref,
  ssrContextKey
} from "vue";
import type {
  ManualRevisionRecord,
  ManualRevisionRecordSummary
} from "@deepwrite/contracts/renderer";
import ManualRevisionHistoryDialog from "./ManualRevisionHistoryDialog.vue";

const component = Object.assign({}, ManualRevisionHistoryDialog, {
  render: compileClientRender(
    new URL("./ManualRevisionHistoryDialog.vue", import.meta.url)
  )
});

vi.mock("../ui-confirm", () => ({ uiConfirm: vi.fn(async () => true) }));
vi.mock("../ui-feedback", () => ({
  uiMessage: {
    error: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}));
vi.mock("./AppIcon.vue", () => ({
  default: defineComponent({ render: () => h("svg") })
}));
vi.mock("./ManualRevisionExperiencePanel.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));
vi.mock("./ManualRevisionTransferDialog.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));
vi.mock("./book-management/BookManagementChildDialog.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));

class VNodeEl {
  parent: VNodeEl | null = null;
  children: VNodeEl[] = [];
  props: Record<string, unknown> = {};
  checked = false;
  value = "";
  text = "";
  focus = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  constructor(readonly tag: string) {}
}

function collect(
  node: VNodeEl,
  match: (el: VNodeEl) => boolean,
  out: VNodeEl[] = []
): VNodeEl[] {
  if (match(node)) out.push(node);
  for (const child of node.children) collect(child, match, out);
  return out;
}

function removeEl(node: VNodeEl) {
  if (node.parent) {
    const idx = node.parent.children.indexOf(node);
    if (idx >= 0) node.parent.children.splice(idx, 1);
  }
  node.parent = null;
}

const body = new VNodeEl("body");
const renderer = createRenderer<VNodeEl, VNodeEl>({
  patchProp: (el, key, _prev, value) => {
    el.props[key] = value;
  },
  insert(el, parent, anchor) {
    removeEl(el);
    el.parent = parent;
    const idx = anchor ? parent.children.indexOf(anchor) : -1;
    if (idx >= 0) parent.children.splice(idx, 0, el);
    else parent.children.push(el);
  },
  remove: removeEl,
  createElement: (tag) => new VNodeEl(tag),
  createText: (text) => {
    const el = new VNodeEl("#text");
    el.text = text;
    return el;
  },
  createComment: () => new VNodeEl("#comment"),
  setText: (el, text) => {
    el.text = text;
  },
  setElementText: (el, text) => {
    el.children = [];
    el.text = text;
  },
  parentNode: (el) => el.parent,
  nextSibling: (el) =>
    el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
  querySelector: () => body
});

async function flush() {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}

function makeSummary(contentVersion: string): ManualRevisionRecordSummary {
  return {
    workspace: "short",
    bookId: "book_1",
    id: "mr_20261228T100000_abcd1234",
    fileName: "manual-revisions/mr_20261228T100000_abcd1234.md",
    targetKey: "catalog:book_1:draft-1",
    target: { workspace: "catalog", bookId: "book_1", documentId: "draft-1" },
    documentTitle: "第一节",
    documentPath: ["正文", "第一节"],
    title: "精修记录",
    overallNote: "备注不变",
    startedAt: "2026-12-28T10:00:00.000Z",
    savedAt: "2026-12-28T10:00:00.000Z",
    stats: { changeCount: 2, includedCount: 2, addedChars: 4, deletedChars: 4 },
    analysisLinks: [],
    contentVersion
  };
}

function makeRecord(reasons: [string, string]): ManualRevisionRecord {
  return {
    ...makeSummary("v1"),
    schemaVersion: 1,
    beforeSha256: "a".repeat(64),
    afterSha256: "b".repeat(64),
    fullTextAvailable: false,
    changes: [
      {
        id: "chg_01",
        kind: "replace",
        before: "旧一",
        after: "新一",
        beforeStart: 1,
        afterStart: 1,
        contextBefore: "",
        contextAfter: "",
        reason: reasons[0],
        included: true,
        possibleNoise: false,
        coarse: false
      },
      {
        id: "chg_02",
        kind: "replace",
        before: "旧二",
        after: "新二",
        beforeStart: 2,
        afterStart: 2,
        contextBefore: "",
        contextAfter: "",
        reason: reasons[1],
        included: true,
        possibleNoise: false,
        coarse: false
      }
    ]
  };
}

describe("ManualRevisionHistoryDialog", () => {
  afterEach(() => {
    body.children = [];
    vi.clearAllMocks();
  });

  it("reloads record detail when only contentVersion changes and preserves unsaved local reason input", async () => {
    vi.stubGlobal("document", { activeElement: null });
    const recordsRef = ref<ManualRevisionRecordSummary[]>([
      makeSummary("ver_initial")
    ]);
    let currentReasons: [string, string] = ["初始理由一", "初始理由二"];
    const loadRecord = vi.fn(async () => makeRecord(currentReasons));

    const root = new VNodeEl("div");
    const app = renderer.createApp(
      defineComponent({
        render: () =>
          h(component, {
            open: true,
            book: { workspace: "short", bookId: "book_1" },
            initialTab: "records",
            records: recordsRef.value,
            experience: null,
            loadRecord,
            updateRecordMeta: vi.fn(),
            deleteRecord: vi.fn(),
            clearData: vi.fn(),
            saveExperience: vi.fn()
          })
      })
    );
    app.provide(ssrContextKey, {});
    app.mount(root);
    await flush();

    expect(loadRecord).toHaveBeenCalledTimes(1);
    const reasonInputs = () =>
      collect(
        body,
        (el) => el.tag === "input" && el.props.class === "revision-reason-input"
      );
    expect(reasonInputs()).toHaveLength(2);
    expect(reasonInputs()[0]!.props.value).toBe("初始理由一");
    expect(reasonInputs()[1]!.props.value).toBe("初始理由二");

    // User starts typing an unsaved local reason in card #1 (no blur/change yet)
    const onInput = reasonInputs()[0]!.props.onInput as (
      event: unknown
    ) => void;
    onInput({ target: { value: "本地正在输入的草稿" } });
    await flush();
    expect(reasonInputs()[0]!.props.value).toBe("本地正在输入的草稿");

    // Another window edits ONLY reason on disk -> summary changes ONLY contentVersion
    currentReasons = ["其他窗口改了一", "其他窗口改了二"];
    recordsRef.value = [makeSummary("ver_reason_updated")];
    await flush();

    // Detail must reload automatically
    expect(loadRecord).toHaveBeenCalledTimes(2);
    // Card #2 (no local unsaved edit) refreshes to the remote reason
    expect(reasonInputs()[1]!.props.value).toBe("其他窗口改了二");
    // Card #1 (active unsaved local edit) preserves user's local draft!
    expect(reasonInputs()[0]!.props.value).toBe("本地正在输入的草稿");

    app.unmount();
  });
});

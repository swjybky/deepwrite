import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRenderer,
  defineComponent,
  h,
  nextTick,
  ssrContextKey
} from "vue";
import { manualRevisionUiKey } from "../composables/manualRevisionUiBridge";
import ManualRevisionTransferDialog, {
  type ManualRevisionTransferRequest
} from "./ManualRevisionTransferDialog.vue";

const component = Object.assign({}, ManualRevisionTransferDialog, {
  render: compileClientRender(
    new URL("./ManualRevisionTransferDialog.vue", import.meta.url)
  )
});

const { uiConfirmMock, uiMessageMock, importRecordsMock, summarizeBooksMock } =
  vi.hoisted(() => ({
    uiConfirmMock: vi.fn(),
    uiMessageMock: {
      error: vi.fn(),
      warning: vi.fn(),
      success: vi.fn(),
      info: vi.fn()
    },
    importRecordsMock: vi.fn(),
    summarizeBooksMock: vi.fn(async () => [])
  }));

vi.mock("../ui-confirm", () => ({ uiConfirm: uiConfirmMock }));
vi.mock("../ui-feedback", () => ({ uiMessage: uiMessageMock }));
vi.mock("../api/deepwrite", () => ({
  deepwriteApi: () => ({
    manualRevisions: {
      importRecords: importRecordsMock,
      summarizeBooks: summarizeBooksMock,
      readExperience: vi.fn(async () => ({
        workspace: "short",
        bookId: "book_src",
        fileName: "manual-revisions/distilled-experience.md",
        exists: true,
        content: "# 来源经验\n"
      }))
    }
  })
}));
vi.mock("./book-management/BookManagementChildDialog.vue", () => ({
  default: defineComponent({
    emits: ["close", "submit"],
    setup(_props, { slots, emit }) {
      return () =>
        h("form", { onSubmit: () => emit("submit") }, [
          slots.default?.(),
          slots.actions?.()
        ]);
    }
  })
}));
vi.mock("./BookBindingsPicker.vue", () => ({
  default: defineComponent({
    props: {
      items: { type: Array, default: () => [] },
      selected: { type: Object, default: () => new Set() }
    },
    emits: ["toggle", "update:search"],
    setup(props, { emit }) {
      return () =>
        h(
          "div",
          { class: "mock-picker" },
          (props.items as Array<{ id: string; title: string }>).map((item) =>
            h(
              "button",
              {
                type: "button",
                "data-row-id": item.id,
                onClick: () => emit("toggle", item.id)
              },
              item.title
            )
          )
        );
    }
  })
}));

class VNodeEl {
  parent: VNodeEl | null = null;
  children: VNodeEl[] = [];
  props: Record<string, unknown> = {};
  listeners = new Map<string, Array<(event: unknown) => void>>();
  checked = false;
  value = "";
  text = "";
  constructor(readonly tag: string) {}
  querySelector() {
    return null;
  }
  addEventListener(type: string, fn: (event: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: (event: unknown) => void) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchChange(checked: boolean) {
    this.checked = checked;
    const event = { target: this };
    for (const fn of this.listeners.get("change") ?? []) fn(event);
    const onChange = this.props.onChange as
      ((event: unknown) => void) | undefined;
    onChange?.(event);
  }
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

function textOf(node: VNodeEl): string {
  if (node.tag === "#text") return node.text;
  return node.children.map(textOf).join("");
}

function removeEl(node: VNodeEl) {
  if (node.parent) {
    const idx = node.parent.children.indexOf(node);
    if (idx >= 0) node.parent.children.splice(idx, 1);
  }
  node.parent = null;
}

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
  querySelector: () => null
});

function setCheckboxByLabel(
  root: VNodeEl,
  labelSubstring: string,
  checked: boolean
) {
  const labels = collect(root, (el) => el.tag === "label");
  const target = labels.find((el) => textOf(el).includes(labelSubstring));
  if (!target) throw new Error(`Checkbox label not found: ${labelSubstring}`);
  const input = collect(target, (el) => el.tag === "input")[0]!;
  expect(input.props.disabled).toBeFalsy();
  input.dispatchChange(checked);
}

async function flush() {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}

describe("ManualRevisionTransferDialog", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  function mountDialog(options: {
    request: ManualRevisionTransferRequest;
    experience?: string;
    experienceDirty?: boolean;
    existingRecordCount?: number;
  }) {
    const container = new VNodeEl("div");
    const onClose = vi.fn();
    const onLoadedExperience = vi.fn();
    const appendExperience = vi.fn(() => 1);
    const replaceExperience = vi.fn(() => true);
    const saveExperience = vi.fn(async () => true);
    const refreshBookData = vi.fn(async () => undefined);

    const app = renderer.createApp(
      defineComponent({
        render: () =>
          h(component, {
            request: options.request,
            book: { workspace: "short", bookId: "book_target" },
            experience: options.experience ?? "# 现有经验\n",
            experienceDirty: options.experienceDirty ?? false,
            recordIds: ["mr_existing_1"],
            existingRecordCount: options.existingRecordCount ?? 2,
            saveExperience,
            appendExperience,
            replaceExperience,
            onClose,
            onLoadedExperience
          })
      })
    );
    app.provide(ssrContextKey, {});
    app.provide(manualRevisionUiKey, {
      books: () => [],
      refreshBookData,
      mergeExperience: vi.fn()
    } as never);
    app.mount(container);
    return {
      container,
      onClose,
      onLoadedExperience,
      appendExperience,
      replaceExperience,
      unmount: () => app.unmount()
    };
  }

  it("separates replace records from replace experience and prompts before overwriting unsaved experience draft", async () => {
    importRecordsMock.mockResolvedValue({ added: 1, skipped: 0, invalid: 0 });
    uiConfirmMock.mockResolvedValue(true);

    const mounted = mountDialog({
      request: {
        mode: "load",
        from: "records",
        files: [
          {
            title: "外部包",
            experience: "# 导入经验\n",
            records: ["raw-record-1"]
          }
        ]
      },
      experience: "# 本地未保存草稿\n",
      experienceDirty: true,
      existingRecordCount: 2
    });
    await flush();

    // Ticking ONLY "覆盖现有记录" must NOT overwrite experience draft
    setCheckboxByLabel(mounted.container, "覆盖现有记录", true);
    await flush();

    const form = collect(mounted.container, (el) => el.tag === "form")[0]!;
    await (form.props.onSubmit as () => Promise<void>)();
    await flush();

    expect(uiConfirmMock).toHaveBeenCalledTimes(1);
    expect(importRecordsMock).toHaveBeenCalledWith(
      expect.objectContaining({ replace: true })
    );
    expect(mounted.replaceExperience).not.toHaveBeenCalled();
    expect(mounted.appendExperience).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it("requires dedicated confirmation for replacing unsaved experience draft and cancels cleanly", async () => {
    uiConfirmMock.mockResolvedValueOnce(false);
    const mounted = mountDialog({
      request: {
        mode: "load",
        from: "experience",
        files: [
          {
            title: "纯经验包",
            experience: "# 新经验\n",
            records: []
          }
        ]
      },
      experience: "# 本地未保存草稿\n",
      experienceDirty: true,
      existingRecordCount: 0
    });
    await flush();

    setCheckboxByLabel(mounted.container, "覆盖现有经验", true);
    await flush();

    const form = collect(mounted.container, (el) => el.tag === "form")[0]!;
    await (form.props.onSubmit as () => Promise<void>)();
    await flush();

    expect(uiConfirmMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("未保存"),
        danger: true
      })
    );
    expect(mounted.replaceExperience).not.toHaveBeenCalled();
    expect(mounted.appendExperience).not.toHaveBeenCalled();
    expect(mounted.onClose).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it("sends multi-file replace as a single batch and keeps dialog open with selection on failure", async () => {
    uiConfirmMock.mockResolvedValue(true);
    importRecordsMock.mockRejectedValue(
      Object.assign(new Error("invalid"), {
        code: "manual_revisions.replace_invalid"
      })
    );

    const mounted = mountDialog({
      request: {
        mode: "load",
        from: "records",
        files: [
          { title: "文件一", experience: "# 经验一", records: ["rec-1"] },
          { title: "文件二", experience: "# 经验二", records: ["rec-bad"] }
        ]
      },
      existingRecordCount: 3
    });
    await flush();

    setCheckboxByLabel(mounted.container, "覆盖现有记录", true);
    await flush();

    const form = collect(mounted.container, (el) => el.tag === "form")[0]!;
    await (form.props.onSubmit as () => Promise<void>)();
    await flush();

    expect(importRecordsMock).toHaveBeenCalledTimes(1);
    expect(importRecordsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        replace: true,
        source: {
          kind: "batch",
          sources: [
            {
              sourceTitle: "文件一",
              source: { kind: "texts", texts: ["rec-1"] }
            },
            {
              sourceTitle: "文件二",
              source: { kind: "texts", texts: ["rec-bad"] }
            }
          ]
        }
      })
    );
    expect(uiMessageMock.error).toHaveBeenCalled();
    expect(mounted.onClose).not.toHaveBeenCalled();
    expect(mounted.appendExperience).not.toHaveBeenCalled();
    expect(mounted.replaceExperience).not.toHaveBeenCalled();
    // Both file rows remain present in the dialog
    const rowButtons = collect(
      mounted.container,
      (el) => el.tag === "button" && typeof el.props["data-row-id"] === "string"
    );
    expect(rowButtons).toHaveLength(2);
    mounted.unmount();
  });
});

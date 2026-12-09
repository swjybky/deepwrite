import {
  EditorState,
  Plugin,
  TextSelection,
  type Transaction
} from "prosemirror-state";
import { EditorView, Decoration, DecorationSet } from "prosemirror-view";
import { tableEditing } from "prosemirror-tables";
import { RichMarkdownSource } from "./source";
import { richMarkdownKeymap } from "./keymap";
import { richMarkdownInputRules } from "./inputRules";
import { imageEditingPlugin } from "./imageEditing";
import { registerRichMarkdownEditor } from "../richMarkdownBridge";
import type { MarkdownSourceEdit } from "../bookImageInsertion";
import { useEditorComposition } from "../../composables/useEditorComposition";

export interface RichMarkdownOptions {
  content: string;
  editable: boolean;
  documentKey?: string | undefined;
  annotateHeadings?: boolean | undefined;
  maxLength?: number | undefined;
  resolveImage?: ((path: string) => string | undefined) | undefined;
  label: string;
  edit(edit: MarkdownSourceEdit): void;
  composing(value: boolean): void;
  undo(): void;
  redo(): void;
  keydown(event: KeyboardEvent): void;
}
function sourceEdit(before: string, after: string): MarkdownSourceEdit {
  let start = 0,
    end = before.length,
    afterEnd = after.length;
  while (start < end && start < afterEnd && before[start] === after[start])
    start += 1;
  while (
    end > start &&
    afterEnd > start &&
    before[end - 1] === after[afterEnd - 1]
  ) {
    end -= 1;
    afterEnd -= 1;
  }
  return { start, end, text: after.slice(start, afterEnd) };
}
const HEADING_DECO_REFRESH_META = "rich-markdown-refresh-headings";

export function buildHeadingDecorations(
  doc: import("prosemirror-model").Node,
  annotateHeadings: boolean
): DecorationSet {
  if (!annotateHeadings) return DecorationSet.empty;
  const decos: Decoration[] = [];
  let heading = 0;
  doc.forEach((node, position) => {
    if (node.type.name === "heading") {
      decos.push(
        Decoration.node(position, position + node.nodeSize, {
          "data-markdown-heading-index": String(heading++)
        })
      );
    }
  });
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

export function transactionTouchesHeading(
  transaction: Transaction,
  oldDoc: import("prosemirror-model").Node,
  newDoc: import("prosemirror-model").Node
): boolean {
  const maps = transaction.mapping.maps;
  let oldStart = Infinity;
  let oldEnd = -1;
  let newStart = Infinity;
  let newEnd = -1;
  for (let i = 0; i < maps.length; i += 1) {
    const stepMap = maps[i]!;
    const toOld = i > 0 ? transaction.mapping.slice(0, i).invert() : null;
    const toNew = i + 1 < maps.length ? transaction.mapping.slice(i + 1) : null;
    stepMap.forEach((oStart, oEnd, nStart, nEnd) => {
      const os = toOld ? toOld.map(oStart, -1) : oStart;
      const oe = toOld ? toOld.map(oEnd, 1) : oEnd;
      const ns = toNew ? toNew.map(nStart, -1) : nStart;
      const ne = toNew ? toNew.map(nEnd, 1) : nEnd;
      if (os < oldStart) oldStart = os;
      if (oe > oldEnd) oldEnd = oe;
      if (ns < newStart) newStart = ns;
      if (ne > newEnd) newEnd = ne;
    });
  }
  const hasHeadingInRange = (
    doc: import("prosemirror-model").Node,
    from: number,
    to: number
  ): boolean => {
    if (to < 0 || from === Infinity || !doc.childCount) return false;
    const clampedFrom = Math.max(0, Math.min(doc.content.size, from));
    const clampedTo = Math.max(clampedFrom, Math.min(doc.content.size, to));
    const resolvedFrom = doc.resolve(clampedFrom);
    const resolvedTo = doc.resolve(clampedTo);
    const startIdx = Math.max(
      0,
      resolvedFrom.depth === 0
        ? resolvedFrom.index(0) - 1
        : resolvedFrom.index(0)
    );
    const endIdx = Math.min(
      doc.childCount - 1,
      resolvedTo.depth === 0 ? resolvedTo.index(0) : resolvedTo.index(0)
    );
    for (let idx = startIdx; idx <= endIdx; idx += 1) {
      if (doc.child(idx).type.name === "heading") return true;
    }
    return false;
  };
  return (
    hasHeadingInRange(oldDoc, oldStart, oldEnd) ||
    hasHeadingInRange(newDoc, newStart, newEnd)
  );
}

export function fitsMarkdownLength(
  source: RichMarkdownSource,
  transaction: Transaction,
  maxLength: number
): boolean {
  const doc = transaction.doc;
  const paragraph = doc.firstChild;
  if (
    doc.childCount === 1 &&
    paragraph?.type.name === "paragraph" &&
    paragraph.childCount === 1 &&
    paragraph.firstChild?.isText &&
    !paragraph.firstChild.marks.length &&
    // A plain paragraph can escape each character once. The original length
    // also covers any whitespace preserved before and after the paragraph.
    source.original.length + 2 * paragraph.content.size + 2 <= maxLength
  ) {
    return true;
  }
  return source.serialize(doc).length <= maxLength;
}

export function createRichMarkdownEditor(
  host: HTMLElement,
  root: HTMLElement,
  initial: RichMarkdownOptions
) {
  let options = initial;
  let source = new RichMarkdownSource(
    options.content,
    Boolean(options.resolveImage)
  );
  let content = options.content;
  let pending: {
    type: string;
    timestamp: number;
    selection: { start: number; end: number };
  } | null = null;
  let compositionTimer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;
  const composition = useEditorComposition({
    onChange: (value) => options.composing(value)
  });
  function selection() {
    const currentSelection = view.state.selection;
    if (currentSelection.empty) {
      const point = source.offset(view.state.doc, currentSelection.from);
      return { start: point, end: point };
    }
    return {
      start: source.offset(view.state.doc, currentSelection.from),
      end: source.offset(view.state.doc, currentSelection.to, true)
    };
  }
  function commit() {
    if (!options.editable || destroyed) return;
    const next = source.serialize(view.state.doc);
    if (next === content) {
      pending = null;
      return;
    }
    const edit = sourceEdit(content, next);
    const after = selection(),
      input = pending;
    content = next;
    pending = null;
    options.edit({
      ...edit,
      input: {
        inputType: input?.type ?? "",
        timestamp: input?.timestamp ?? performance.now(),
        selectionBefore: input?.selection ?? {
          start: edit.start,
          end: edit.end
        },
        selectionAfter: after
      }
    });
  }
  function remember(type: string, timestamp: number) {
    if (!pending) pending = { type, timestamp, selection: selection() };
  }
  function imageView(node: import("prosemirror-model").Node) {
    const figure = host.ownerDocument.createElement("figure");
    figure.className = "markdown-image";
    figure.contentEditable = "false";
    figure.dataset.imagePath = String(node.attrs.src);
    const image = host.ownerDocument.createElement("img");
    image.alt = String(node.attrs.alt ?? "");
    image.loading = "lazy";
    const url = options.resolveImage?.(String(node.attrs.src));
    if (url) image.src = url;
    figure.append(image);
    return { dom: figure };
  }
  function decorations(current: EditorState) {
    return buildHeadingDecorations(
      current.doc,
      Boolean(options.annotateHeadings)
    );
  }
  function state(document = source.document) {
    return EditorState.create({
      doc: document,
      plugins: [
        richMarkdownInputRules(),
        ...richMarkdownKeymap({
          undo() {
            pending = null;
            options.undo();
          },
          redo() {
            pending = null;
            options.redo();
          }
        }),
        tableEditing(),
        imageEditingPlugin(),
        new Plugin({
          filterTransaction(transaction) {
            if (!transaction.docChanged) return true;
            if (!options.editable) return false;
            source.track(transaction);
            if (options.maxLength === undefined) return true;
            return fitsMarkdownLength(source, transaction, options.maxLength);
          },
          state: {
            init: (_config, current) => decorations(current),
            apply: (transaction, previous, oldState, current) => {
              if (transaction.getMeta(HEADING_DECO_REFRESH_META)) {
                return decorations(current);
              }
              if (!transaction.docChanged) return previous;
              if (!options.annotateHeadings) return DecorationSet.empty;
              if (
                transactionTouchesHeading(
                  transaction,
                  oldState.doc,
                  current.doc
                )
              ) {
                return decorations(current);
              }
              return previous.map(transaction.mapping, current.doc);
            }
          },
          props: {
            decorations(current) {
              return this.getState(current) as DecorationSet;
            }
          }
        })
      ]
    });
  }
  function dispatch(transaction: Transaction) {
    const result = view.state.applyTransaction(transaction);
    view.updateState(result.state);
    if (
      result.transactions.some((entry) => entry.docChanged) &&
      !composition.isComposing.value
    )
      commit();
  }
  function createView() {
    return new EditorView(host, {
      state: state(),
      editable: () => options.editable,
      attributes: {
        class: "editable-markdown-document",
        "aria-label": options.label,
        spellcheck: "false"
      },
      nodeViews: { image: imageView },
      dispatchTransaction: dispatch,
      handleKeyDown(_view, event) {
        if (event.isComposing || composition.isComposing.value) return false;
        if (event.key === "Enter") remember("insertParagraph", event.timeStamp);
        // History is owned by the parent; do not also invoke its shortcut handler.
        if (
          (event.metaKey || event.ctrlKey) &&
          ["z", "y"].includes(event.key.toLowerCase())
        )
          return false;
        options.keydown(event);
        return event.defaultPrevented;
      },
      handleClick(_view, _position, event) {
        if (
          event.target instanceof Element &&
          event.target.closest("a") &&
          !event.metaKey &&
          !event.ctrlKey
        )
          event.preventDefault();
        return false;
      },
      handleDOMEvents: {
        beforeinput(_view, event) {
          if (!options.editable) {
            event.preventDefault();
            return true;
          }
          if (
            event.inputType === "historyUndo" ||
            event.inputType === "historyRedo"
          ) {
            event.preventDefault();
            pending = null;
            if (event.inputType === "historyUndo") options.undo();
            else options.redo();
            return true;
          }
          remember(event.inputType, event.timeStamp);
          if (event.isComposing) composition.start();
          return false;
        },
        compositionstart(_view, event) {
          remember("", event.timeStamp);
          composition.start();
          return false;
        },
        compositionend() {
          clearTimeout(compositionTimer);
          compositionTimer = setTimeout(() => {
            composition.finish(() => {});
            commit();
          }, 0);
          return false;
        },
        drop(_view, event) {
          if (event.dataTransfer?.files.length) {
            event.preventDefault();
            return true;
          }
          return false;
        }
      },
      handlePaste(_view, event) {
        if (event.clipboardData?.files.length) {
          event.preventDefault();
          return true;
        }
        return false;
      }
    });
  }
  const view = createView();
  const release = registerRichMarkdownEditor(root, {
    selection,
    select(start, end, focus = true) {
      const closest = (offset: number) =>
        view.state.doc.resolve(source.position(view.state.doc, offset));
      view.dispatch(
        view.state.tr
          .setSelection(TextSelection.between(closest(start), closest(end)))
          .scrollIntoView()
      );
      if (focus) view.focus();
    },
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus()
  });
  return {
    update(next: RichMarkdownOptions) {
      const prevEditable = options.editable;
      const prevLabel = options.label;
      const prevAnnotateHeadings = Boolean(options.annotateHeadings);
      const changedDocument = next.documentKey !== options.documentKey;
      const reset =
        changedDocument ||
        next.content !== content ||
        (!next.editable && composition.isComposing.value);
      options = next;
      if (reset) {
        clearTimeout(compositionTimer);
        composition.reset();
        pending = null;
        const old = view.state.doc;
        source = new RichMarkdownSource(
          next.content,
          Boolean(next.resolveImage)
        );
        content = next.content;
        const document = source.document;
        let nextState = state(document);
        if (!changedDocument && view.hasFocus()) {
          const difference = old.content.findDiffEnd(document.content);
          const position = Math.min(
            document.content.size,
            difference?.b ?? view.state.selection.head
          );
          nextState = nextState.apply(
            nextState.tr.setSelection(
              TextSelection.near(document.resolve(position))
            )
          );
        }
        view.updateState(nextState);
      } else if (Boolean(next.annotateHeadings) !== prevAnnotateHeadings) {
        view.updateState(
          view.state.apply(
            view.state.tr.setMeta(HEADING_DECO_REFRESH_META, true)
          )
        );
      }
      if (next.editable !== prevEditable || next.label !== prevLabel) {
        view.setProps({
          editable: () => options.editable,
          attributes: {
            class: "editable-markdown-document",
            "aria-label": options.label,
            spellcheck: "false"
          }
        });
      }
    },
    destroy() {
      destroyed = true;
      clearTimeout(compositionTimer);
      composition.reset();
      release();
      view.destroy();
    }
  };
}

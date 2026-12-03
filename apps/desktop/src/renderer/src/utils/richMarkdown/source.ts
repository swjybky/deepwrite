import { Fragment, Slice, type Node } from "prosemirror-model";
import { TextSelection, type Transaction } from "prosemirror-state";
import { parseRichMarkdownWithTokens, serializeRichBlock } from "./markdown";
import {
  imageTailParagraphPosition,
  withImageTailParagraph
} from "./imageEditing";
import { buildMyersOperations, type DiffOperation } from "@deepwrite/shared";

export interface RichMarkdownBlock {
  node: Node;
  position: number;
  start: number;
  end: number;
  before: string;
  text: string;
}
interface OriginalBlock {
  first: number;
  last: number;
  start: number;
  end: number;
  text: string;
}

function findBlockByPosition(
  blocks: readonly RichMarkdownBlock[],
  position: number,
  end: boolean
): RichMarkdownBlock | undefined {
  let low = 0;
  let high = blocks.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const entry = blocks[mid]!;
    const entryEnd = entry.position + entry.node.nodeSize;
    if (end) {
      if (position <= entry.position) {
        high = mid - 1;
      } else if (position > entryEnd) {
        low = mid + 1;
      } else {
        return entry;
      }
    } else if (position < entry.position) {
      high = mid - 1;
    } else if (position >= entryEnd) {
      low = mid + 1;
    } else {
      return entry;
    }
  }
  return blocks.at(-1);
}

function findBlockByOffset(
  blocks: readonly RichMarkdownBlock[],
  offset: number
): RichMarkdownBlock | undefined {
  let low = 0;
  let high = blocks.length - 1;
  let match: RichMarkdownBlock | undefined;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const entry = blocks[mid]!;
    if (offset <= entry.end) {
      match = entry;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return match ?? blocks.at(-1);
}

/** Untouched nodes retain their original Markdown, including unsupported literal text. */
export class RichMarkdownSource {
  readonly document: Node;
  private originals = new WeakMap<Node, OriginalBlock>();
  private origins = new WeakMap<Node, OriginalBlock>();
  private serializedBlocks = new WeakMap<Node, string>();
  private alignments = new WeakMap<
    Node,
    { canonical: string; operations: DiffOperation[] | undefined }
  >();
  private cachedBlocksDoc: Node | null = null;
  private cachedBlocks: RichMarkdownBlock[] = [];
  private cachedSerializedDoc: Node | null = null;
  private cachedSerialized = "";
  private prefix = "";
  private suffix = "";
  constructor(
    readonly original: string,
    images: boolean
  ) {
    const { document, tokens } = parseRichMarkdownWithTokens(original, images);
    this.document = withImageTailParagraph(document);
    const offsets = [0];
    for (let index = 0; index < original.length; index += 1)
      if (original[index] === "\n") offsets.push(index + 1);
    const ranges: { start: number; end: number }[] = [];
    let depth = 0;
    for (const token of tokens) {
      if (depth === 0 && token.map && token.nesting >= 0) {
        const start = offsets[token.map[0]] ?? original.length;
        let end = offsets[token.map[1]] ?? original.length;
        if (original[end - 1] === "\n") end -= 1;
        if (original[end - 1] === "\r") end -= 1;
        ranges.push({ start, end });
      }
      depth += token.nesting;
    }
    this.document.forEach((node, _position, index) => {
      const range = ranges[index];
      if (range)
        this.originals.set(node, {
          ...range,
          first: index,
          last: index,
          text: original.slice(range.start, range.end)
        });
    });
    this.prefix = original.slice(0, ranges[0]?.start ?? 0);
    this.suffix = original.slice(ranges.at(-1)?.end ?? original.length);
  }
  private serializeNode(node: Node): string {
    let text = this.serializedBlocks.get(node);
    if (text === undefined) {
      text = serializeRichBlock(node);
      this.serializedBlocks.set(node, text);
    }
    return text;
  }
  /** Carry source boundaries through splits/joins, without reusing changed text. */
  track(transaction: Transaction): void {
    const maps = transaction.mapping.maps;
    if (!maps.length) return;
    const before = transaction.before;
    const beforeChildCount = before.childCount;
    if (!beforeChildCount) return;

    let touchedStart = Infinity;
    let touchedEnd = -1;
    for (let index = maps.length - 1; index >= 0; index -= 1) {
      const stepMap = maps[index]!;
      const inv =
        index > 0 ? transaction.mapping.slice(0, index).invert() : null;
      stepMap.forEach((oldStart, oldEnd) => {
        const mappedStart = inv ? inv.map(oldStart, -1) : oldStart;
        const mappedEnd = inv ? inv.map(oldEnd, 1) : oldEnd;
        if (mappedStart < touchedStart) touchedStart = mappedStart;
        if (mappedEnd > touchedEnd) touchedEnd = mappedEnd;
      });
    }
    if (touchedEnd < 0 || touchedStart === Infinity) return;

    const clampedStart = Math.max(
      0,
      Math.min(before.content.size, touchedStart)
    );
    const clampedEnd = Math.max(
      clampedStart,
      Math.min(before.content.size, touchedEnd)
    );
    const resolvedStart = before.resolve(clampedStart);
    let startIndex = resolvedStart.index(0);
    let position =
      resolvedStart.depth > 0 ? resolvedStart.before(1) : resolvedStart.pos;
    if (startIndex >= beforeChildCount) {
      startIndex = beforeChildCount - 1;
      position -= before.child(startIndex).nodeSize;
    }
    if (startIndex > 0) {
      startIndex -= 1;
      position -= before.child(startIndex).nodeSize;
    }
    const resolvedEnd = before.resolve(clampedEnd);
    const endIndex = Math.min(beforeChildCount - 1, resolvedEnd.index(0) + 1);

    const mapped = new Map<number, OriginalBlock>();
    for (let index = startIndex; index <= endIndex; index += 1) {
      const node = before.child(index);
      const nodeSize = node.nodeSize;
      const origin = this.originals.get(node) ?? this.origins.get(node);
      if (origin) {
        const start = transaction.mapping.map(position, 1);
        const end = transaction.mapping.map(position + nodeSize, -1);
        if (end > start) {
          const from = transaction.doc.resolve(start).index(0);
          const to = transaction.doc.resolve(end);
          const last = to.index(0) - (to.depth === 0 ? 1 : 0);
          for (let target = from; target <= last; target += 1) {
            const previous = mapped.get(target);
            mapped.set(
              target,
              previous
                ? { ...previous, last: origin.last, end: origin.end }
                : origin
            );
          }
        }
      }
      position += nodeSize;
    }
    for (const [index, origin] of mapped) {
      const targetNode = transaction.doc.child(index);
      if (!this.originals.has(targetNode)) {
        this.origins.set(targetNode, origin);
      }
    }
    if (this.cachedBlocksDoc === transaction.doc) {
      this.cachedBlocksDoc = null;
    }
    if (this.cachedSerializedDoc === transaction.doc) {
      this.cachedSerializedDoc = null;
    }
  }
  blocks(document: Node): RichMarkdownBlock[] {
    if (this.cachedBlocksDoc === document) return this.cachedBlocks;
    const result: RichMarkdownBlock[] = [];
    let previous: OriginalBlock | undefined;
    let offset = this.prefix.length;
    const tailPosition = imageTailParagraphPosition(document);
    document.forEach((node, position) => {
      if (position === tailPosition) {
        const end = offset + this.suffix.length;
        result.push({ node, position, start: end, end, before: "", text: "" });
        return;
      }
      const original = this.originals.get(node);
      const origin = original ?? this.origins.get(node);
      const before = result.length
        ? previous && origin && origin.first === previous.last + 1
          ? this.original.slice(previous.end, origin.start)
          : "\n\n"
        : this.prefix;
      if (result.length) offset += before.length;
      const text = original?.text ?? this.serializeNode(node);
      result.push({
        node,
        position,
        start: offset,
        end: offset + text.length,
        before,
        text
      });
      offset += text.length;
      previous = origin;
    });
    this.cachedBlocksDoc = document;
    this.cachedBlocks = result;
    return result;
  }
  serialize(document: Node): string {
    if (document === this.document) return this.original;
    if (this.cachedSerializedDoc === document) return this.cachedSerialized;
    if (document.eq(this.document)) {
      this.cachedSerializedDoc = document;
      this.cachedSerialized = this.original;
      return this.original;
    }
    const blocks = this.blocks(document);
    const result =
      blocks.length === 1 && !blocks[0]!.text
        ? ""
        : blocks.map((block) => block.before + block.text).join("") +
          this.suffix;
    this.cachedSerializedDoc = document;
    this.cachedSerialized = result;
    return result;
  }
  offset(document: Node, position: number, end = false): number {
    const blocks = this.blocks(document);
    const block = findBlockByPosition(blocks, position, end);
    if (!block) return 0;
    if (block.node.isAtom || position <= block.position)
      return end ? block.end : block.start;
    if (position >= block.position + block.node.nodeSize) return block.end;
    const resolved = document.resolve(position);
    if (!resolved.parent.inlineContent) {
      const nearby = TextSelection.near(resolved, end ? -1 : 1).from;
      return nearby !== position
        ? this.offset(document, nearby, end)
        : block.start;
    }
    const marker = "\ufdd0";
    const localDoc = document.type.create(null, block.node);
    const localPos = position - block.position;
    const marks = localDoc.resolve(localPos).marks();
    const markedNode = localDoc.replace(
      localPos,
      localPos,
      new Slice(Fragment.from(document.type.schema.text(marker, marks)), 0, 0)
    ).firstChild!;
    const marked = serializeRichBlock(markedNode);
    const point = marked.indexOf(marker);
    const canonical = marked.replace(marker, "");
    if (canonical === block.text) return block.start + point;
    let alignment = this.alignments.get(block.node);
    if (alignment?.canonical !== canonical) {
      alignment = {
        canonical,
        operations: buildMyersOperations(
          canonical.split(""),
          block.text.split("")
        )
      };
      this.alignments.set(block.node, alignment);
    }
    let left = 0,
      right = 0;
    if (alignment.operations) {
      for (const operation of alignment.operations) {
        if (operation.type === "context") {
          if (left + operation.text.length >= point)
            return block.start + right + Math.max(0, point - left);
          left += operation.text.length;
          right += operation.text.length;
        } else if (operation.type === "deletion") left += operation.text.length;
        else right += operation.text.length;
      }
      return block.start + right;
    }
    // Keep selection mapping bounded for blocks beyond the diff work budget.
    while (left < point && right < block.text.length) {
      if (canonical[left] === block.text[right]) {
        left += 1;
        right += 1;
      } else if (/[\s*_~`\\#+>\-|]/u.test(canonical[left] ?? "")) left += 1;
      else if (/[\s*_~`\\#+>\-|]/u.test(block.text[right] ?? "")) right += 1;
      else {
        left += 1;
        right += 1;
      }
    }
    return block.start + right;
  }
  position(document: Node, offset: number): number {
    const blocks = this.blocks(document);
    const tail = blocks.at(-1);
    const block =
      tail &&
      tail.position === imageTailParagraphPosition(document) &&
      offset >= tail.start
        ? tail
        : findBlockByOffset(blocks, offset);
    if (!block) return 0;
    let closest = block.position,
      distance = Infinity;
    document.nodesBetween(
      block.position,
      block.position + block.node.nodeSize,
      (node, position) => {
        if (!node.inlineContent) return;
        let low = position + 1,
          high = low + node.content.size;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (this.offset(document, middle) < offset) low = middle + 1;
          else high = middle;
        }
        const difference = Math.abs(this.offset(document, low) - offset);
        if (difference < distance) {
          distance = difference;
          closest = low;
        }
        return false;
      }
    );
    return closest;
  }
}

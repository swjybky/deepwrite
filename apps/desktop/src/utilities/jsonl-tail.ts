import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { record } from "./antigravity-permission";

const CHUNK_BYTES = 256 * 1024;

/**
 * Returns the complete entries appended to a growing JSONL file since the last
 * read. Reads are synchronous so that callers can flush a member's transcript
 * right before they report its result.
 */
export function createJsonlTail(path: string) {
  let offset = 0;
  let rest = Buffer.alloc(0);
  return function read(): Record<string, unknown>[] {
    const lines: string[] = [];
    let file: number | undefined;
    try {
      file = openSync(path, "r");
      const { size } = fstatSync(file);
      while (offset < size) {
        const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, size - offset));
        const bytes = readSync(file, chunk, 0, chunk.length, offset);
        if (!bytes) break;
        offset += bytes;
        // Split on bytes, since a chunk may end inside a character.
        rest = Buffer.concat([rest, chunk.subarray(0, bytes)]);
        const end = rest.lastIndexOf(0x0a);
        if (end < 0) continue;
        lines.push(...rest.subarray(0, end).toString("utf8").split("\n"));
        rest = rest.subarray(end + 1);
      }
    } catch {
      // The agent may not have created the file yet. Watching is best effort.
    } finally {
      if (file !== undefined) closeSync(file);
    }
    return lines.flatMap((line) => {
      try {
        return line.trim() ? [record(JSON.parse(line))] : [];
      } catch {
        return [];
      }
    });
  };
}

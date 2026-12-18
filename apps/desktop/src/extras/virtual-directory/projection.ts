import { createHash } from "node:crypto";
import type { MappedBookEntry } from "@deepwrite/contracts";
import type { SharedAssetKey } from "./shared-asset-hub";
export type Tool = (
  tool: string,
  args: Record<string, unknown>
) => Promise<unknown>;
export type Book = Pick<
  MappedBookEntry,
  "bookId" | "bookType" | "folderName"
> & { title: string };
export type Target =
  | { kind: "document"; documentId: string }
  | { kind: "context" }
  | {
      kind: "skill" | "material";
      libraryId: string;
      entryId: string;
      nativeSource?: string;
    }
  | { kind: "preset"; presetId: string }
  | { kind: "team"; teamId: string };
export interface ProjectionFile {
  path: string;
  text: string;
  target?: Target;
  revision?: string;
  assetKey?: SharedAssetKey;
  deletable?: boolean;
}
export const sha = (s: string) =>
  createHash("sha256").update(s.replace(/\r\n/gu, "\n")).digest("hex");
export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
export const ordinal = (n: number) => String(n + 1).padStart(2, "0");
export async function page(call: Tool, args: Record<string, string>) {
  let offset: number | null = 0;
  let text = "",
    revision = "";
  do {
    const page: {
      content: string;
      revision: string;
      nextOffset: number | null;
    } = (await call("entryId" in args ? "read_entry" : "read_document", {
      ...args,
      offset,
      maxCharacters: 50000
    })) as { content: string; revision: string; nextOffset: number | null };
    if (offset && revision !== page.revision)
      throw Error("Document changed while reading.");
    revision = page.revision;
    text += page.content;
    if (page.nextOffset !== null && page.nextOffset <= offset)
      throw Error("Invalid page cursor.");
    offset = page.nextOffset;
  } while (offset !== null);
  return { text, revision };
}

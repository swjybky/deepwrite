import {
  WeMediaWritingIndexSchema,
  WritingFileSchema,
  WritingSearchResultSchema,
  type WeMediaWritingIndex
} from "@deepwrite/contracts";
import type { AgentRunInput } from "../runtime-types";
import {
  createWritingQuery,
  type WritingReader
} from "../short-agent-tools/core-reader";

export interface WeMediaWritingReader extends Pick<
  WritingReader,
  "file" | "runId" | "search"
> {
  index(signal?: AbortSignal): Promise<WeMediaWritingIndex>;
}

export function createWeMediaWritingReader(
  input: AgentRunInput,
  bookId: string
): WeMediaWritingReader | undefined {
  const query = createWritingQuery(input, bookId, "wemedia");
  if (!query) return undefined;
  return {
    runId: input.runId,
    async index(signal) {
      const index = WeMediaWritingIndexSchema.parse(
        await query({ mode: "index" }, signal)
      );
      if (index.id !== bookId)
        throw new Error("WeMedia workspace id mismatch.");
      return index;
    },
    async file(documentId, range, signal) {
      const file = WritingFileSchema.parse(
        await query({ mode: "file", documentId, ...range }, signal)
      );
      if (file.id !== documentId) throw new Error("WeMedia stage id mismatch.");
      return file;
    },
    search: async (text, limit, signal) =>
      WritingSearchResultSchema.parse(
        await query({ mode: "search", query: text, limit }, signal)
      )
  };
}

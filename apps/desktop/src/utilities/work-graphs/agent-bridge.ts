import {
  createEnvelope,
  WorkGraphCommandEnvelopeSchema,
  WorkGraphResultSchemas,
  WritingReadCommandSchema,
  WritingIndexSchema,
  WritingFileSchema,
  type WorkGraphBookRef,
  type PromptLocale,
  type CommandResult,
  type WorkGraphCommandEnvelope,
  type WritingReadCommand,
  type WritingReadQuery
} from "@deepwrite/contracts";
import type { WorkGraphToolBridge } from "@deepwrite/pi-runtime-adapter";
import {
  createId,
  formatScriptPreparseSummary,
  parseScriptScenes,
  type ScriptEpisode
} from "@deepwrite/shared";

export function createGraphBridge(
  book: WorkGraphBookRef,
  sessionId: string,
  runId: string,
  locale: PromptLocale,
  execute: (
    command: WorkGraphCommandEnvelope | WritingReadCommand,
    signal?: AbortSignal
  ) => Promise<CommandResult>
): WorkGraphToolBridge {
  const options = () => ({
    id: createId("cmd"),
    context: { sessionId, runId, resourceId: book.projectId }
  });
  async function request(
    command: WorkGraphCommandEnvelope | WritingReadCommand,
    signal?: AbortSignal
  ) {
    const result = await execute(command, signal);
    if (result.status !== "accepted") throw new Error(result.error.message);
    return result.payload;
  }
  async function graph<T extends keyof typeof WorkGraphResultSchemas>(
    type: T,
    input: object,
    signal?: AbortSignal
  ) {
    const command = WorkGraphCommandEnvelopeSchema.parse(
      createEnvelope(type, { ...input, book }, options())
    );
    return request(command, signal);
  }
  return {
    list: async (signal) =>
      WorkGraphResultSchemas["workGraphs.list"].parse(
        await graph("workGraphs.list", {}, signal)
      ),
    read: async (graphId, signal) =>
      WorkGraphResultSchemas["workGraphs.read"].parse(
        await graph("workGraphs.read", { graphId }, signal)
      ),
    create: async (input, signal) =>
      WorkGraphResultSchemas["workGraphs.create"].parse(
        await graph("workGraphs.create", input, signal)
      ),
    applyPatch: async (input, signal) =>
      WorkGraphResultSchemas["workGraphs.applyPatch"].parse(
        await graph("workGraphs.applyPatch", input, signal)
      ),
    changedSources: async (graphId, signal) =>
      WorkGraphResultSchemas["workGraphs.changedSources"].parse(
        await graph("workGraphs.changedSources", { graphId, locale }, signal)
      ),
    async preparseScriptScenes(signal) {
      if (book.projectType !== "script") return null;
      const query = (query: WritingReadQuery) =>
        request(
          WritingReadCommandSchema.parse(
            createEnvelope(
              "catalog.readWritingWorkspace",
              { bookId: book.projectId, bookType: "script", query },
              options()
            )
          ),
          signal
        );
      const index = WritingIndexSchema.parse(await query({ mode: "index" }));
      const episodes: ScriptEpisode[] = [];
      for (const section of index.sections) {
        let body = "";
        for (;;) {
          const file = WritingFileSchema.parse(
            await query({
              mode: "file",
              documentId: section.body.id,
              offset: body.length,
              limit: 50000
            })
          );
          body += file.content;
          if (body.length >= file.length || !file.content) break;
        }
        episodes.push({ episodeId: section.id, title: section.title, body });
      }
      return formatScriptPreparseSummary(parseScriptScenes(episodes), locale);
    }
  };
}

import type { PromptLocale, WritingSearchResult } from "@deepwrite/contracts";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { buildSnippet } from "./academic-agent-tools/search";

export const searchQueryParameter = Type.String({
  minLength: 1,
  maxLength: 300
});

const MAX_DOCUMENTS = 50;

export interface SearchableDocument {
  documentId: string;
  kind: string;
  id: string;
  document?: "body" | "state";
  title: string;
  /** Text changed in this run and not saved yet; it replaces the Core match. */
  pendingContent?: string | undefined;
}

/** Lists the matching lines of one document that `read` just returned. */
export function matchingLines(
  result: AgentToolResult<unknown>,
  query: string
): string {
  return (
    result.content
      .flatMap((part) =>
        part.type === "text"
          ? part.text
              .split("\n")
              .filter((line) => line.includes(query))
              .map((line) => line.slice(0, 500))
          : []
      )
      .slice(0, 50)
      .join("\n") || "No matches in this document slice."
  );
}

/**
 * Searches the saved work through Core and overlays this run's pending text.
 * Snippets are not read evidence, so they never authorize an overwrite.
 */
export async function searchWholeWork(
  reader:
    | {
        search(
          query: string,
          limit: number,
          signal?: AbortSignal
        ): Promise<WritingSearchResult>;
      }
    | undefined,
  documents: readonly SearchableDocument[],
  query: string,
  locale: PromptLocale | undefined,
  signal?: AbortSignal
): Promise<string> {
  const english = locale === "en-US";
  const text = query.trim();
  if (!text)
    throw new Error(
      english ? "query cannot be blank." : "query：检索词不能为空。"
    );
  if (!reader)
    throw new Error(
      english ? "Core reader unavailable." : "当前运行的 Core 只读桥不可用。"
    );
  const saved = new Map(
    (await reader.search(text, 100, signal)).matches.map((match) => [
      match.documentId,
      match
    ])
  );
  const needle = text.toLowerCase();
  const hits = documents.flatMap((document) => {
    const { pendingContent, title } = document;
    const match =
      pendingContent === undefined
        ? saved.get(document.documentId)
        : (buildSnippet(pendingContent, needle) ??
          (title.toLowerCase().includes(needle)
            ? { snippet: pendingContent.slice(0, 160), matchCount: 1 }
            : undefined));
    return match
      ? [{ ...document, snippet: match.snippet, matchCount: match.matchCount }]
      : [];
  });
  if (!hits.length)
    return english
      ? `No matches for “${text}” in this work.`
      : `全书没有找到「${text}」。`;
  const shown = hits.slice(0, MAX_DOCUMENTS);
  return [
    english
      ? `“${text}” appears in ${hits.length} document(s). Each entry shows its first match; pass kind and id to list every matching line of one document.`
      : `「${text}」出现在 ${hits.length} 处文档中。每条只显示首个命中片段；传入 kind 和 id 可列出单个文档的全部命中行。`,
    ...shown.map((hit, index) => {
      const target = [
        `kind=${hit.kind}`,
        `id=${hit.id}`,
        ...(hit.document ? [`document=${hit.document}`] : []),
        `matches=${hit.matchCount}`
      ].join(", ");
      return `${index + 1}. ${hit.title} (${target})\n   ${hit.snippet}`;
    }),
    ...(hits.length > shown.length
      ? [
          english
            ? `Only the first ${shown.length} are shown. Use a more specific query.`
            : `仅显示前 ${shown.length} 处，请使用更具体的检索词。`
        ]
      : [])
  ].join("\n");
}

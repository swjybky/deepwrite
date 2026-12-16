import { randomUUID } from "node:crypto";
import {
  createEnvelope,
  ManualRevisionRecordIdSchema,
  ManualRevisionResults,
  type CommandResult,
  type ManualRevisionCommandEnvelope,
  type ManualRevisionExperienceDocument,
  type ManualRevisionRecord,
  type ManualRevisionRecordSummary,
  type ManualRevisionWorkspace,
  type PromptLocale
} from "@deepwrite/contracts";
import type { AgentRunInput } from "./runtime-types";

type ReadCommand = Extract<
  ManualRevisionCommandEnvelope,
  {
    type:
      | "manualRevisions.list"
      | "manualRevisions.read"
      | "manualRevisions.readExperience";
  }
>;
export type ManualRevisionCommandExecutor = (
  command: ReadCommand,
  signal?: AbortSignal
) => Promise<CommandResult>;

export interface ManualRevisionReader {
  list(signal?: AbortSignal): Promise<ManualRevisionRecordSummary[]>;
  read(
    recordId: string,
    signal?: AbortSignal
  ): Promise<ManualRevisionRecord | null>;
  readExperience(
    signal?: AbortSignal
  ): Promise<ManualRevisionExperienceDocument>;
}

export function createCoreManualRevisionReader(
  input: AgentRunInput,
  workspace: ManualRevisionWorkspace,
  bookId: string
): ManualRevisionReader | undefined {
  const execute = input.manualRevisionCommandExecutor;
  if (!execute) return undefined;
  const book = { workspace, bookId };
  const options = () => ({
    id: randomUUID(),
    context: {
      sessionId: input.sessionId,
      runId: input.runId,
      resourceId: bookId
    }
  });
  const query = async (command: ReadCommand, signal?: AbortSignal) => {
    const result = await execute(command, signal ?? input.signal);
    if (result.status === "accepted") return result.payload;
    if (
      command.type === "manualRevisions.read" &&
      result.error.code === "manual_revisions.not_found"
    )
      return null;
    throw new Error(
      input.promptLocale === "en-US"
        ? `Could not read this book's manual revisions (${result.error.code}).`
        : `无法读取本书手搓修改记录（${result.error.code}）。`
    );
  };
  return {
    async list(signal) {
      return ManualRevisionResults.list.parse(
        await query(
          createEnvelope("manualRevisions.list", book, options()),
          signal
        )
      );
    },
    async read(recordId, signal) {
      const payload = await query(
        createEnvelope(
          "manualRevisions.read",
          { ...book, recordId },
          options()
        ),
        signal
      );
      return payload === null
        ? null
        : ManualRevisionResults.read.parse(payload);
    },
    async readExperience(signal) {
      return ManualRevisionResults.readExperience.parse(
        await query(
          createEnvelope("manualRevisions.readExperience", book, options()),
          signal
        )
      );
    }
  };
}

const newestFirst = (
  a: ManualRevisionRecordSummary,
  b: ManualRevisionRecordSummary
) => Date.parse(b.savedAt) - Date.parse(a.savedAt);

function recordHeader(record: ManualRevisionRecordSummary, english: boolean) {
  const { id, title, documentTitle, savedAt, stats, analysisLinks } = record;
  const distilled = analysisLinks.length > 0;
  return english
    ? `${id} · ${title} · Source: ${documentTitle} · ${savedAt} · ${stats.includedCount}/${stats.changeCount} included · ${distilled ? "distilled" : "not distilled"}`
    : `${id} · ${title} · 来源：${documentTitle} · ${savedAt} · 计入 ${stats.includedCount}/${stats.changeCount} · ${distilled ? "已沉淀" : "未沉淀"}`;
}

export function formatManualRevisionCatalog(
  records: readonly ManualRevisionRecordSummary[],
  experience: ManualRevisionExperienceDocument,
  locale: PromptLocale = "zh-CN"
): string {
  const english = locale === "en-US";
  if (!experience.exists && !records.length)
    return english
      ? "This book has no manual revision records or Distilled Experience. Start Manual Edit Recording in the editor toolbar and save a sample."
      : "本书暂无手搓修改记录或沉淀经验。请先在编辑器工具栏开启「手搓修改记录」并保存样本。";
  const recent = records.toSorted(newestFirst).slice(0, 30);
  const info = experience.exists
    ? [
        experience.updatedAt,
        `${Array.from(experience.content).length} ${english ? "characters" : "字"}`
      ]
        .filter(Boolean)
        .join(" · ")
    : english
      ? "none"
      : "暂无";
  return [
    english ? `Distilled Experience: ${info}` : `本书沉淀经验：${info}`,
    english
      ? `Manual revisions: ${records.length} total, latest ${recent.length}`
      : `手搓修改记录共 ${records.length} 条，最近 ${recent.length} 条`,
    ...recent.map((record) => {
      const note = record.overallNote.trim().replace(/\s+/gu, " ");
      return `- ${recordHeader(record, english)}${note ? " · " + note.slice(0, 120) + (note.length > 120 ? "…" : "") : ""}`;
    })
  ].join("\n");
}

interface SliceOptions {
  offset?: number | undefined;
  limit?: number | undefined;
  head?: number | undefined;
  tail?: number | undefined;
  range?: "head" | "tail" | "full" | undefined;
  max_chars?: number | undefined;
}

function slice(
  text: string,
  options: SliceOptions,
  locale: PromptLocale
): string {
  const { offset = 0, limit, head, tail, range, max_chars } = options;
  const length =
    head ??
    tail ??
    limit ??
    (range === "full" ? 50_000 : (max_chars ?? (range ? 2_000 : 50_000)));
  const modes = [
    head !== undefined,
    tail !== undefined,
    range !== undefined || max_chars !== undefined,
    options.offset !== undefined || limit !== undefined
  ];
  if (
    modes.filter(Boolean).length > 1 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(length) ||
    length < 1
  )
    throw new Error(
      locale === "en-US"
        ? "Use one valid slice: offset/limit, head, tail or range/max_chars."
        : "请指定一种有效分段方式：offset/limit、head、tail 或 range/max_chars。"
    );
  const size = Math.min(length, 50_000);
  if (offset === 0 && text.length <= size) return text;
  const chars = Array.from(text);
  return (
    range === "tail" || tail !== undefined
      ? chars.slice(-size)
      : chars.slice(offset, offset + size)
  ).join("");
}

export function formatManualRevisionExperience(
  experience: ManualRevisionExperienceDocument,
  locale: PromptLocale = "zh-CN",
  options: SliceOptions = {}
): string {
  if (!experience.exists)
    return locale === "en-US"
      ? "This book has no Distilled Experience yet."
      : "本书暂无沉淀经验。";
  return slice(experience.content, options, locale);
}

export function formatManualRevisionRecord(
  record: ManualRevisionRecord,
  locale: PromptLocale = "zh-CN",
  options: SliceOptions = {}
): string {
  const english = locale === "en-US";
  const lines = [
    recordHeader(record, english),
    `[${english ? "Overall note" : "整体修改说明"}] ${record.overallNote}`
  ];
  let omitted = 0;
  for (const change of record.changes) {
    if (change.included === false) {
      omitted++;
      continue;
    }
    lines.push(
      "",
      `[${english ? "Context before" : "前文上下文"}] ${change.contextBefore}`,
      `[${english ? "Before" : "改前"}] ${change.before}`,
      `[${english ? "After" : "改后"}] ${change.after}`,
      `[${english ? "Context after" : "后文上下文"}] ${change.contextAfter}`,
      `[${english ? "Author reason" : "作者理由"}] ${change.reason}`
    );
  }
  if (omitted)
    lines.push(
      english
        ? `Omitted ${omitted} author-excluded minor edit(s)`
        : `已省略 ${omitted} 处作者排除的字词微调`
    );
  return slice(lines.join("\n"), options, locale);
}

export async function executeManualRevisionRead(
  reader: ManualRevisionReader | undefined,
  request: SliceOptions & {
    id?: string | undefined;
    signal?: AbortSignal | undefined;
  },
  locale: PromptLocale = "zh-CN"
): Promise<string> {
  const english = locale === "en-US";
  if (!reader)
    throw new Error(
      english
        ? "Manual revision reader unavailable."
        : "当前无法读取手搓修改记录。"
    );
  const { signal } = request;
  signal?.throwIfAborted();
  let id = request.id?.trim();
  if (!id || id === "list" || id === "manual_revisions") {
    const [records, experience] = await Promise.all([
      reader.list(signal),
      reader.readExperience(signal)
    ]);
    return formatManualRevisionCatalog(records, experience, locale);
  }
  if (id === "experience" || id === "manual_revision_experience")
    return formatManualRevisionExperience(
      await reader.readExperience(signal),
      locale,
      request
    );
  if (id === "latest" || id === "manual_revision_latest") {
    id = (await reader.list(signal)).toSorted(newestFirst)[0]?.id;
    if (!id)
      return english
        ? "This book has no manual revision records."
        : "本书暂无手搓修改记录。";
  }
  const record = ManualRevisionRecordIdSchema.safeParse(id).success
    ? await reader.read(id, signal)
    : null;
  if (!record)
    return english
      ? "Manual revision record not found. Check the catalog."
      : "未找到该手搓修改记录，请核对目录。";
  return formatManualRevisionRecord(record, locale, request);
}

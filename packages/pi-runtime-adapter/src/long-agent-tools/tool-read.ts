import { executeManualRevisionRead } from "../manual-revision-read";
import { createHash } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { StringEnum } from "../string-enum";
import { Type } from "typebox";
import { defineTool, textResult } from "./shared";
import {
  chapterContextIdParameter,
  documentParameter,
  entityIdParameter,
  strictObject
} from "./schemas";
import { LONG_STAGE_ROOTS } from "./entity-registry";
import { longEntityMeta } from "./entity-records";
import { normalizeChapterContext, resolveLongTarget } from "./target";
import { sliceLongContent, type LongToolContext } from "./context";
import {
  writingReadContentCountLine,
  WRITING_READ_CONTENT_COUNT_DESCRIPTION
} from "../writing-content-counts";

const continuityProposalSource =
  "内容来自本轮连续性归档提案。归档结果以账本状态为准。";

function metaLines(meta: Record<string, unknown>): string[] {
  return Object.entries(meta).flatMap(([key, value]) => {
    if (value === undefined || value === "" || value === null) return [];
    const text = Array.isArray(value) ? value.join("、") : String(value);
    return text ? [`${key}: ${text}`] : [];
  });
}

export function buildReadTool(ctx: LongToolContext): AgentTool {
  return defineTool({
    name: "read",
    label: "读取对象正文",
    description:
      "手搓记录只读 id：manual_revisions（目录）、manual_revision_experience（经验）、manual_revision_latest（最新）或 mr_...。按稳定业务 id 读取正文与精简信息；人物和章卡须给 document。默认全文，修改前可指定 range=full（忽略 max_chars）。range=head|tail 读开头或结尾，max_chars 默认2000、上限8000，单独传入时默认 range=head。单次返回覆盖全文才算完整读取。人物 current_state/history 默认映射最新账本，可用 chapter_id 指定章。全文未变且仍在上下文时返回重复读取提示；修改已有正文前必须完整读取。" +
      WRITING_READ_CONTENT_COUNT_DESCRIPTION,
    parameters: strictObject({
      id: entityIdParameter,
      document: Type.Optional(documentParameter),
      chapter_id: Type.Optional(chapterContextIdParameter),
      range: Type.Optional(StringEnum(["full", "head", "tail"] as const)),
      max_chars: Type.Optional(
        Type.Number({
          description:
            "读取片段字符数，整数1–8000，默认2000；单独传入时按 range=head 读取，range=full 时忽略。"
        })
      )
    }),
    execute: async (toolCallId, params, signal) => {
      if (
        params.id === "manual_revisions" ||
        params.id === "manual_revision_experience" ||
        params.id === "manual_revision_latest" ||
        params.id.startsWith("mr_")
      ) {
        const text = await executeManualRevisionRead(
          ctx.input.manualRevisionReader,
          { ...params, signal },
          ctx.input.promptLocale
        );
        const key = `manual:${params.id}:${params.range ?? ""}:${params.max_chars ?? ""}`;
        const fingerprint = createHash("sha256").update(text).digest("hex");
        if (ctx.retainedReads.get(key)?.fingerprint === fingerprint)
          return textResult(
            ctx.input.promptLocale === "en-US"
              ? "Unchanged since the last read. See the earlier result."
              : "自上次读取后未变化，原文仍在上文。"
          );
        ctx.retainedReads.set(key, { fingerprint, toolCallId });
        return textResult(text);
      }
      const normalized: string[] = [];
      const range =
        params.range ?? (params.max_chars !== undefined ? "head" : "full");
      if (params.max_chars !== undefined && !params.range) {
        normalized.push("单独 max_chars 按 range=head 读取");
      }
      const chapterId = normalizeChapterContext(params.id, params.chapter_id);
      if (chapterId !== params.chapter_id) {
        normalized.push("移除与章节 id 相同的重复 chapter_id");
      }
      const result = (text: string) =>
        textResult(
          (normalized.length
            ? `【参数归一化】${normalized.join("；")}\n`
            : "") + text
        );
      const maximum = params.max_chars ?? 2_000;
      if (
        range !== "full" &&
        (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 8_000)
      )
        throw new Error("max_chars 必须是1–8000的整数。");
      const index = await ctx.reloadIndex(signal);
      const target = resolveLongTarget(index, {
        id: params.id,
        ...(params.document ? { document: params.document } : {}),
        ...(chapterId ? { chapter_id: chapterId } : {})
      });
      if (
        target.kind !== "agents_md" &&
        !ctx.readableRoots.has(LONG_STAGE_ROOTS[target.stage])
      )
        throw new Error(`当前智能体无权读取 ${target.stage} 阶段。`);
      const character = index.characters.find(({ id }) => id === params.id);
      const meta =
        target.addressing === "field"
          ? metaLines(longEntityMeta(target.record))
          : character
            ? metaLines({
                name: character.name,
                aliases: character.aliases,
                type_id: character.group
              })
            : [];
      const id =
        target.addressing !== "document"
          ? target.id
          : (target.publicId ?? target.id);
      const document =
        target.addressing !== "document"
          ? undefined
          : (target.publicDocument ?? target.document);
      const header = `${target.title}（${id}${document ? `／${document}` : ""}）`;
      const excerpt = (
        part: { content: string; totalCharacters: number },
        source?: string
      ) =>
        result(
          [
            "片段，修改前须完整读取。",
            `仅返回${range === "tail" ? "结尾" : "开头"} ${Array.from(part.content).length}/${part.totalCharacters} 个字符（含空白）。请用 range="full" 读取全文。`,
            header,
            ...meta,
            ...(source ? [source] : []),
            writingReadContentCountLine(part.content, true),
            "",
            part.content
          ].join("\n")
        );
      let content: string;
      let key: string;
      let source: string | undefined;
      if (target.addressing === "agents_md") {
        const live = await ctx.readAgentsMd(signal);
        content = live.content;
        if (range !== "full") {
          const part = sliceLongContent(content, range, maximum);
          if (!part.complete) return excerpt(part);
        }
        if (live.truncated) {
          return result(
            [
              header,
              "读取状态：长篇上下文快照已截断，不能据此全文覆盖修改。",
              writingReadContentCountLine(content, true),
              "",
              content || "（正文为空）"
            ].join("\n")
          );
        }
        key = "record:agents_md";
        ctx.fullyReadRecords.set("agents_md", content);
      } else if (
        target.addressing === "field" ||
        target.inlineContent !== undefined
      ) {
        content =
          target.addressing === "field"
            ? target.content
            : target.inlineContent!;
        if (range !== "full") {
          const part = sliceLongContent(content, range, maximum);
          if (!part.complete) return excerpt(part);
        }
        if (target.addressing === "field") {
          key = `record:${target.id}`;
          ctx.fullyReadRecords.set(target.id, content);
        } else {
          key = `inline:${id}/${document ?? ""}@${chapterId ?? ""}`;
        }
      } else {
        const live =
          range === "full"
            ? {
                ...(await ctx.readWholeDocument(target.file, signal)),
                complete: true as const
              }
            : await ctx.readDocumentRange(target.file, range, maximum, signal);
        if (live.fromContinuityProposal) source = continuityProposalSource;
        if (!live.complete) return excerpt(live, source);
        content = live.content;
        key = `file:${live.file.id}`;
        ctx.fullyReadDocuments.set(live.file.id, { file: live.file, content });
      }
      const text = [
        header,
        ...meta,
        ...(source ? [source] : []),
        "已完整读取。",
        writingReadContentCountLine(content),
        "",
        content || "（正文为空）"
      ].join("\n");
      const fingerprint = createHash("sha256").update(text).digest("hex");
      if (ctx.retainedReads.get(key)?.fingerprint === fingerprint)
        return result(
          [
            header,
            ...(source ? [source] : []),
            "该文档自上次读取后未变化，原文仍在上文。"
          ].join("\n")
        );
      ctx.retainedReads.set(key, { fingerprint, toolCallId });
      return result(
        text +
          (Array.from(content).length > 8_000
            ? "\n\n本文较长；只需结尾或片段时可用 range / search。"
            : "")
      );
    }
  });
}

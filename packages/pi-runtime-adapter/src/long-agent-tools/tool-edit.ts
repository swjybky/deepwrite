import { createHash } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import {
  LONG_AGENTS_MD_MAX_CHARACTERS,
  LongWorkspaceOperationSchema,
  longAgentsMdCharacterCount,
  parseLongForeshadowingBody,
  serializeLongForeshadowingBody
} from "@deepwrite/contracts";
import {
  overwriteModeParameter,
  REPLACE_ALL_OVERWRITE_MODE,
  WRITING_EDIT_CONTENT_DESCRIPTION,
  WRITING_EDIT_CONTENT_GUIDANCE,
  WRITING_EDIT_OVERWRITE_DESCRIPTION,
  WRITING_EDIT_OVERWRITE_RECOVERY
} from "../writing-edit-guidance";
import {
  resolveWritingEditSummary,
  WRITING_EDIT_SUMMARY_DESCRIPTION
} from "../writing-edit-summary";
import { StringEnum } from "../string-enum";
import { defineTool, textResult } from "./shared";
import {
  chapterContextIdParameter,
  contentParameter,
  documentParameter,
  editMetaParameter,
  entityIdParameter,
  strictObject
} from "./schemas";
import { characterMetadataOperations } from "./character-metadata";
import { chapterMetadataOperations } from "./chapter-metadata";
import { LONG_ENTITY_KIND_LABELS, LONG_STAGE_ROOTS } from "./entity-registry";
import {
  longEntityContentPatch,
  longEntityUpdateOperationType,
  longMetaPatch
} from "./entity-records";
import { formLongProposal } from "./proposals";
import {
  WRITING_CONTENT_COUNT_DESCRIPTION,
  type WritingContentTarget
} from "../writing-content-counts";
import { longRecordContentTarget } from "./content-counts";
import {
  normalizeChapterContext,
  resolveLongTarget,
  type LongResolvedTarget
} from "./target";
import { longStructureUpdateOperation } from "./structure-operations";
import { volumeChapterOrderOperation } from "./volume-chapter-order";
import {
  chapterTitleReviewContent,
  volumeChapterTitleOperations
} from "./volume-chapter-titles";
import type { LongToolContext } from "./context";

interface Replacement {
  original_text: string;
  new_text: string;
}

export function applyReplacements(
  source: string,
  replacements: readonly Replacement[]
): { content: string } | { failure: string } {
  let content = source;
  for (const replacement of replacements) {
    const first = content.indexOf(replacement.original_text);
    const second =
      first < 0
        ? -1
        : content.indexOf(
            replacement.original_text,
            first + replacement.original_text.length
          );
    if (first < 0 || second >= 0) {
      return {
        failure: `未替换：原文片段必须唯一存在：${replacement.original_text.slice(0, 80)}`
      };
    }
    content =
      content.slice(0, first) +
      replacement.new_text +
      content.slice(first + replacement.original_text.length);
  }
  return { content };
}

interface BodyChange {
  content?: string;
  replacements?: readonly Replacement[];
  append?: string;
  insert?: { anchor: string; position: "before" | "after"; text: string };
}

function applyBodyChange(
  source: string,
  { content, replacements, append, insert }: BodyChange
): { content: string } | { failure: string } {
  if (content !== undefined) return { content };
  if (append !== undefined) return { content: source + append };
  if (insert) {
    const { anchor, position, text } = insert;
    return applyReplacements(source, [
      {
        original_text: anchor,
        new_text: position === "before" ? text + anchor : anchor + text
      }
    ]);
  }
  return applyReplacements(source, replacements ?? []);
}

function hasBodyChange(params: BodyChange): boolean {
  return (
    params.content !== undefined ||
    params.replacements !== undefined ||
    params.append !== undefined ||
    params.insert !== undefined
  );
}

function requireSingleIntent(
  params: BodyChange & {
    meta?: Record<string, unknown>;
    target: LongResolvedTarget;
  }
): void {
  const bodyIntents = [
    params.content !== undefined,
    (params.replacements?.length ?? 0) > 0,
    params.append !== undefined,
    params.insert !== undefined
  ].filter(Boolean).length;
  if (bodyIntents > 1) {
    throw new Error("content、replacements、append 与 insert 只能选择一种。");
  }
  if (bodyIntents === 0 && !params.meta) {
    throw new Error(
      "edit 至少需要 content、replacements、append、insert 或 meta 其中之一。"
    );
  }
  if (
    params.target.addressing === "document" &&
    params.meta &&
    bodyIntents > 0
  ) {
    throw new Error("文档对象的 meta 修改与正文写入请分成两次调用。");
  }
}

export function buildEditTool(ctx: LongToolContext): AgentTool {
  const {
    writableRoots,
    loadIndex,
    readWholeDocument,
    fullyReadDocuments,
    fullyReadRecords,
    reloadIndex
  } = ctx;
  return defineTool({
    name: "edit",
    label: "修改对象",
    description:
      "修改一个已有对象。" +
      WRITING_EDIT_CONTENT_GUIDANCE +
      "接着原文往后写用 append，在指定位置插入用 insert，两者只传新增文字，同样需要先完整读取非空目标。content、replacements、append、insert 每次只选一种。" +
      "人物 current_state/history 必须传 chapter_id 才能修改指定章文件，不传时是只读的最新账本映射。meta 用于改标题或关系字段；人物 meta 支持 name、aliases、type_id，type_id 将人物移到已有类型末尾。章卡 meta 支持 title、primary_arc_id，primary_arc_id 切换同卷主剧情点，null 解除关联并保持章卡顺序。分卷 meta 支持 title、chapter_order、chapter_titles，chapter_order 按新顺序列出本卷全部章卡 id 来调整章节先后，已写入连续性账本的章节位置固定；chapter_titles 一次修改本卷多个章卡的标题，改两章以上时用它一次提交，不要逐章调用。仅修改人物或章卡 meta 时可省略 document。文档对象的 meta 修改要单独调用。" +
      WRITING_CONTENT_COUNT_DESCRIPTION,
    parameters: strictObject({
      id: entityIdParameter,
      document: Type.Optional(documentParameter),
      chapter_id: Type.Optional(chapterContextIdParameter),
      content: Type.Optional(
        Type.Unsafe<string>({
          ...contentParameter,
          description: WRITING_EDIT_CONTENT_DESCRIPTION
        })
      ),
      replacements: Type.Optional(
        Type.Array(
          strictObject({
            original_text: Type.String({ minLength: 1, maxLength: 200_000 }),
            new_text: Type.String({ maxLength: 200_000 })
          }),
          { minItems: 1, maxItems: 100 }
        )
      ),
      append: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 10_000_000,
          description:
            "原样接在目标正文末尾的新文字，需要换行时显式写入换行符。"
        })
      ),
      insert: Type.Optional(
        strictObject({
          anchor: Type.String({
            minLength: 1,
            maxLength: 200_000,
            description: "目标正文中唯一出现的一段原文，用来定位。"
          }),
          position: StringEnum(["before", "after"] as const, {
            description: "插入到 anchor 之前或之后。"
          }),
          text: Type.String({ minLength: 1, maxLength: 10_000_000 })
        })
      ),
      meta: Type.Optional(editMetaParameter),
      overwrite_mode: overwriteModeParameter(
        WRITING_EDIT_OVERWRITE_DESCRIPTION
      ),
      summary: Type.Optional(
        Type.String({
          maxLength: 1_000,
          description: WRITING_EDIT_SUMMARY_DESCRIPTION
        })
      )
    }),
    executionMode: "sequential",
    execute: async (toolCallId, params, signal) => {
      const chapterId = normalizeChapterContext(params.id, params.chapter_id);
      const document =
        params.document ??
        (params.meta && !hasBodyChange(params) && !chapterId
          ? params.id.startsWith("character_")
            ? "core_profile"
            : params.id.startsWith("chapter_")
              ? "card"
              : undefined
          : undefined);
      const locator = {
        id: params.id,
        ...(document ? { document } : {}),
        ...(chapterId ? { chapter_id: chapterId } : {})
      };
      let index = await loadIndex(signal);
      let target = resolveLongTarget(index, locator);
      if (target.addressing === "agents_md") {
        if (ctx.input.allowWritingContextEdit === false) {
          throw new Error(
            ctx.input.promptLocale === "en-US"
              ? "Subagents cannot edit work context (AGENTS.md). Report long-term preferences or conventions back to the main agent."
              : "子智能体无权修改长篇写作上下文（AGENTS.md），请将需要长期记住的习惯或约定反馈给主智能体处理。"
          );
        }
      } else {
        if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
          throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
        }
        if (LONG_STAGE_ROOTS[target.stage] !== ctx.workspace.activeRoot) {
          index = await reloadIndex(signal);
          target = resolveLongTarget(index, locator);
          if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
            throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
          }
        }
      }
      requireSingleIntent({ ...params, target });
      const operation = params.content === undefined ? "edit" : "write";
      const summary = resolveWritingEditSummary(
        params.summary,
        target.title,
        params
      );
      const timestamp = new Date().toISOString();

      if (target.addressing === "agents_md") {
        if (params.meta) {
          throw new Error("长篇写作上下文（AGENTS.md）不支持 meta 修改。");
        }
        const live = await ctx.readAgentsMd(signal);
        if (live.truncated) {
          throw new Error(
            `长篇上下文当前超过 ${LONG_AGENTS_MD_MAX_CHARACTERS} 个字符上限且已被截断，请精简后再试。`
          );
        }
        const evidence = fullyReadRecords.get("agents_md");
        if (live.content.trim()) {
          if (
            params.content !== undefined &&
            params.overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE
          ) {
            return textResult(WRITING_EDIT_OVERWRITE_RECOVERY);
          }
          if (evidence === undefined) {
            return textResult(`未修改：请先用 read 完整读取 ${target.title}。`);
          }
          if (evidence !== live.content) {
            return textResult(
              `未修改：${target.title} 在你读取后已有改动，请先用 read 完整读取最新内容再修改。`
            );
          }
        }
        const next = applyBodyChange(live.content, params);
        if ("failure" in next) return textResult(next.failure);
        if (params.replacements && evidence === undefined) {
          return textResult(`未修改：请先用 read 完整读取 ${target.title}。`);
        }
        if (next.content === live.content) {
          return textResult("未修改：长篇写作上下文内容未变化。");
        }
        if (
          longAgentsMdCharacterCount(next.content) >
          LONG_AGENTS_MD_MAX_CHARACTERS
        ) {
          throw new Error(
            `长篇上下文超过 ${LONG_AGENTS_MD_MAX_CHARACTERS} 个字符上限。`
          );
        }
        const expectedSha256 = createHash("sha256")
          .update(live.content, "utf8")
          .digest("hex");
        fullyReadRecords.set("agents_md", next.content);
        const update = LongWorkspaceOperationSchema.parse({
          type: "update_agents_md",
          content: next.content,
          expectedSha256
        });
        return formLongProposal(ctx, {
          toolCallId,
          changes: [],
          operations: [update],
          timestamp,
          summary,
          message: `已形成《${target.title}》修改提案，等待客户端审阅。`,
          contentTargets: [
            { title: target.title, id: target.id, content: next.content }
          ],
          review: {
            targetKey: "agents_md",
            targetKind: "agents_md",
            targetId: "agents_md",
            action: "edit",
            title: target.title,
            content: {
              operation,
              beforeText: live.content,
              afterText: next.content
            }
          },
          index
        });
      }

      if (target.addressing === "field") {
        const contentTargets: WritingContentTarget[] = [];
        let nextContent: string | undefined;
        const {
          chapter_order: chapterOrder,
          chapter_titles: chapterTitles,
          ...recordMeta
        } = params.meta ?? {};
        const renames = chapterTitles
          ? volumeChapterTitleOperations(index, target, chapterTitles)
          : [];
        const reorder = chapterOrder
          ? volumeChapterOrderOperation(index, target, chapterOrder)
          : undefined;
        const patch: Record<string, unknown> = longMetaPatch(
          target.kind,
          recordMeta
        );
        if (hasBodyChange(params)) {
          if (target.content.trim()) {
            const evidence = fullyReadRecords.get(target.id);
            if (evidence === undefined || evidence !== target.content) {
              return textResult(`未修改：请先用 read 完整读取 ${target.id}。`);
            }
            if (
              params.content !== undefined &&
              params.overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE
            ) {
              return textResult(WRITING_EDIT_OVERWRITE_RECOVERY);
            }
          }
          const next = applyBodyChange(target.content, params);
          if ("failure" in next) return textResult(next.failure);
          nextContent = next.content;
          Object.assign(
            patch,
            longEntityContentPatch(target.record, next.content)
          );
          fullyReadRecords.set(target.id, next.content);
          contentTargets.push(
            longRecordContentTarget(
              target.kind,
              target.id,
              target.title,
              next.content
            )
          );
        }
        const operations = [
          ...(Object.keys(patch).length > 0
            ? [
                LongWorkspaceOperationSchema.parse({
                  type: longEntityUpdateOperationType(target.record.kind),
                  id: target.id,
                  patch
                })
              ]
            : []),
          ...renames,
          ...(reorder ? [reorder.operation] : [])
        ];
        if (operations.length === 0) {
          return textResult(
            chapterTitles
              ? "无需修改：本卷章卡的标题未变化。"
              : "无需修改：本卷章节顺序未变化。"
          );
        }
        const hasBody = nextContent !== undefined;
        const afterBody =
          hasBody && target.kind === "foreshadowing"
            ? serializeLongForeshadowingBody(
                parseLongForeshadowingBody(nextContent!)
              )
            : nextContent;
        return formLongProposal(ctx, {
          toolCallId,
          changes: [],
          operations,
          timestamp,
          summary: reorder
            ? `${summary}（${reorder.relocation}）`.slice(0, 1_000)
            : summary,
          message: `已形成《${target.title}》修改提案，等待客户端审阅。`,
          contentTargets,
          review: {
            targetKey: `entity:${target.id}`,
            targetKind: target.kind,
            targetId: target.id,
            action: hasBody ? "edit" : "meta",
            title:
              `${LONG_ENTITY_KIND_LABELS[target.kind]} · ${target.title}`.slice(
                0,
                600
              ),
            ...(hasBody
              ? {
                  content: {
                    operation,
                    beforeText: target.content,
                    afterText: afterBody!
                  }
                }
              : renames.length > 0
                ? { content: chapterTitleReviewContent(index, renames) }
                : {})
          },
          index
        });
      }

      if (target.publicId && params.meta) {
        throw new Error("按 chapter_id 定位的人物连续性文档不支持修改 meta。");
      }

      if (params.meta) {
        const metadataEdit =
          target.kind === "character"
            ? characterMetadataOperations(index, target.id, params.meta)
            : target.kind === "chapter_card"
              ? chapterMetadataOperations(index, target.id, params.meta)
              : undefined;
        if (metadataEdit?.operations.length === 0)
          return textResult(
            target.kind === "character"
              ? "无需修改：人物信息和类型归属未变化。"
              : "无需修改：章卡标题和主剧情点未变化。"
          );
        const reviewTitle =
          target.kind === "character"
            ? `人物信息 · ${target.characterName ?? target.title}`
            : target.kind === "chapter_card"
              ? `章卡 · ${target.chapterTitle ?? target.title}`
              : `${LONG_ENTITY_KIND_LABELS[target.kind]} · ${target.title}`;
        return formLongProposal(ctx, {
          toolCallId,
          changes: [],
          operations: metadataEdit?.operations ?? [
            longStructureUpdateOperation(
              index,
              target,
              longMetaPatch(target.kind, params.meta)
            )
          ],
          timestamp,
          summary: metadataEdit?.relocation
            ? `${summary}（${metadataEdit.relocation}）`.slice(0, 1_000)
            : summary,
          message: `已形成《${target.title}》信息修改提案，等待客户端审阅。`,
          review: {
            targetKey: `meta:${target.id}`,
            targetKind: target.kind,
            targetId: target.id,
            action: "meta",
            title: reviewTitle.slice(0, 600)
          },
          index
        });
      }

      if (target.readOnly) {
        throw new Error(
          target.kind === "chapter_card"
            ? "历史章节的连续性文件为只读，仅最新账本提交的末章可以继续修改。"
            : "人物当前状态和历史轨迹映射自最新已提交章节，不能在人物阶段直接修改。"
        );
      }

      const live = await readWholeDocument(target.file, signal);
      const evidence = fullyReadDocuments.get(live.file.id);
      if (live.content.trim()) {
        if (
          params.content !== undefined &&
          params.overwrite_mode !== REPLACE_ALL_OVERWRITE_MODE
        ) {
          return textResult(WRITING_EDIT_OVERWRITE_RECOVERY);
        }
        if (!evidence) {
          return textResult(`未修改：请先用 read 完整读取 ${target.title}。`);
        }
        if (evidence.content !== live.content) {
          // Editing stays open during runs, so this is usually the user.
          return textResult(
            `未修改：${target.title} 在你读取后已有改动（可能是用户正在编辑），请先用 read 完整读取最新内容再修改。`
          );
        }
      }
      const next = applyBodyChange(live.content, params);
      if ("failure" in next) return textResult(next.failure);
      if (params.replacements && !evidence) {
        return textResult(`未修改：请先用 read 完整读取 ${target.title}。`);
      }
      fullyReadDocuments.set(live.file.id, {
        content: next.content,
        file: { ...live.file, updatedAt: timestamp }
      });
      return formLongProposal(ctx, {
        toolCallId,
        changes: [
          {
            target,
            operation,
            beforeText: live.content,
            afterText: next.content,
            file: live.file
          }
        ],
        operations: [],
        timestamp,
        summary,
        message: `已形成《${target.title}》正文${
          operation === "edit" ? "编辑" : "写入"
        }提案，等待客户端审阅。`,
        index
      });
    }
  });
}

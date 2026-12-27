import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import {
  longLedgerCommitChapterIds,
  longLedgerCommitCheckpointChapterId
} from "@deepwrite/contracts";
import { defineTool, textResult } from "./shared";
import {
  chapterContextIdParameter,
  documentParameter,
  entityIdParameter,
  strictObject,
  summaryParameter
} from "./schemas";
import {
  isLongLedgerCommitId,
  LONG_ENTITY_KIND_LABELS,
  LONG_STAGE_ROOTS
} from "./entity-registry";
import { resolveLongEntityTarget } from "./entity-target";
import { resolveLongTarget } from "./target";
import {
  longContinuityDeleteOperation,
  longEntityDeleteOperation
} from "./structure-operations";
import { formLongProposal } from "./proposals";
import type { LongToolContext } from "./context";

function ledgerCommitRangeTitle(
  chapterCardIds: readonly string[],
  titleById: ReadonlyMap<string, string>
): string {
  const firstId = chapterCardIds[0]!;
  const lastId = chapterCardIds.at(-1)!;
  const firstTitle = titleById.get(firstId) ?? firstId;
  const lastTitle = titleById.get(lastId) ?? lastId;
  return chapterCardIds.length === 1
    ? `《${lastTitle}》`
    : `《${firstTitle}》至《${lastTitle}》共 ${chapterCardIds.length} 章`;
}

export function buildDeleteTool(ctx: LongToolContext): AgentTool {
  const { writableRoots, capabilities, loadIndex, reloadIndex } = ctx;
  return defineTool({
    name: "delete",
    label: "删除对象",
    description:
      "删除一个具体对象，或提议删除连续性账本的最新一条提交记录（id 为 commit_*）。不传 document 时删除对象本身；传 document 时只能删除可选的连续性文件：章卡 world_reveals，或人物 current_state/history 配合 chapter_id 按人物成对删除该章连续性文件。删除账本记录仅允许针对最新一条（LIFO），且始终需要用户人工确认（自动审批模式也不自动放行）。世界观分类、人物类型这类容器不能删除。关联影响会显示在审批卡上，由用户确认后解除引用或删除从属内容。",
    parameters: strictObject({
      id: entityIdParameter,
      document: Type.Optional(documentParameter),
      chapter_id: Type.Optional(chapterContextIdParameter),
      summary: Type.Optional(summaryParameter)
    }),
    executionMode: "sequential",
    execute: async (toolCallId, params, signal) => {
      if (isLongLedgerCommitId(params.id)) {
        if (params.document || params.chapter_id) {
          throw new Error(
            "连续性账本记录没有可单独删除的文档；删除最新一条账本记录时不要传 document 或 chapter_id。"
          );
        }
        if (
          !writableRoots.has("continuity_ledger") ||
          !capabilities.has("commit_ledger")
        ) {
          throw new Error("当前智能体无权删除连续性账本记录。");
        }
        const index = await reloadIndex(signal);
        const commits = index.ledger.commits;
        if (commits.length === 0) {
          throw new Error("当前连续性账本没有可删除的提交记录。");
        }
        const targetCommit = commits.find((commit) => commit.id === params.id);
        if (!targetCommit) {
          throw new Error(`连续性账本记录 ${params.id} 不存在。`);
        }
        const latestCommit = commits.at(-1)!;
        if (latestCommit.id !== targetCommit.id) {
          throw new Error(
            `只能删除连续性账本的最新一条记录（LIFO）。目标 ${targetCommit.id}（第 ${targetCommit.sequence} 条）不是最新记录，当前最新记录为 ${latestCommit.id}（第 ${latestCommit.sequence} 条）；如需回退更早记录，请先从最新记录起逐条提议删除，或引导用户在连续性账本界面按顺序删除。`
          );
        }
        const chapterCardIds = longLedgerCommitChapterIds(latestCommit);
        const checkpointChapterCardId =
          longLedgerCommitCheckpointChapterId(latestCommit);
        const titleById = new Map(
          index.plot.chapterCards.map((card) => [card.id, card.title])
        );
        const rangeTitle = ledgerCommitRangeTitle(chapterCardIds, titleById);
        const summary =
          params.summary?.trim() ||
          `删除最新连续性账本记录（第 ${latestCommit.sequence} 条 · ${rangeTitle}）`;
        ctx.rememberLedgerCommitDeleteProposal(index, {
          commitId: latestCommit.id,
          chapterCardIds
        });
        return textResult(
          `已形成删除最新连续性账本记录 ${latestCommit.id}（${rangeTitle}）的提案，该操作属于破坏性变更，必须等待用户在审批卡上人工确认后才会执行（自动审批模式也不自动放行）。用户确认删除后，对应章节将回到待提交状态，届时可重新调用 propose_continuity_commit。`,
          {
            kind: "long-ledger-commit-delete-proposal",
            bookId: ctx.workspace.bookId,
            agentId: ctx.profile.id,
            commitId: latestCommit.id,
            chapterCardIds,
            checkpointChapterCardId,
            sequence: latestCommit.sequence,
            summary
          }
        );
      }

      let index = await loadIndex(signal);
      const timestamp = new Date().toISOString();

      if (params.document) {
        let target = resolveLongTarget(index, {
          id: params.id,
          document: params.document,
          ...(params.chapter_id ? { chapter_id: params.chapter_id } : {})
        });
        if (target.addressing !== "document") {
          throw new Error("该对象没有可单独删除的文档。");
        }
        if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
          throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
        }
        if (LONG_STAGE_ROOTS[target.stage] !== ctx.workspace.activeRoot) {
          index = await reloadIndex(signal);
          target = resolveLongTarget(index, {
            id: params.id,
            document: params.document,
            ...(params.chapter_id ? { chapter_id: params.chapter_id } : {})
          });
          if (target.addressing !== "document") {
            throw new Error("该对象没有可单独删除的文档。");
          }
          if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
            throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
          }
        }
        const summary = params.summary?.trim() || `删除《${target.title}》`;
        return formLongProposal(ctx, {
          toolCallId,
          changes: [],
          operations: [longContinuityDeleteOperation(target)],
          timestamp,
          summary,
          message: `已形成《${target.title}》删除提案，等待客户端确认关联影响。`,
          review: {
            targetKey: `delete:${target.file.id}`,
            targetKind: "continuity_file",
            targetId: target.id,
            action: "delete",
            title: `删除连续性文件 · ${target.title}`.slice(0, 600)
          },
          index
        });
      }

      let target = resolveLongEntityTarget(index, params.id);
      if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
        throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
      }
      if (LONG_STAGE_ROOTS[target.stage] !== ctx.workspace.activeRoot) {
        index = await reloadIndex(signal);
        target = resolveLongEntityTarget(index, params.id);
        if (!writableRoots.has(LONG_STAGE_ROOTS[target.stage])) {
          throw new Error(`当前智能体无权写入 ${target.stage} 阶段。`);
        }
      }
      const summary = params.summary?.trim() || `删除《${target.title}》`;
      return formLongProposal(ctx, {
        toolCallId,
        changes: [],
        operations: [longEntityDeleteOperation(target)],
        timestamp,
        summary,
        message: `已形成《${target.title}》删除提案，等待客户端确认关联影响。`,
        review: {
          targetKey: `delete:${target.id}`,
          targetKind: target.kind,
          targetId: target.id,
          action: "delete",
          title:
            `删除${LONG_ENTITY_KIND_LABELS[target.kind]} · ${target.title}`.slice(
              0,
              600
            )
        },
        index
      });
    }
  });
}

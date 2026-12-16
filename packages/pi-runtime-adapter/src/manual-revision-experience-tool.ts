import {
  ManualRevisionRecordIdSchema,
  type ManualRevisionExperienceProposalEventEnvelope
} from "@deepwrite/contracts";
import { Type } from "typebox";
import type { ManualRevisionReader } from "./manual-revision-read";
import type { AgentRunInput } from "./runtime-types";
import { defineTool } from "./short-agent-tools/schema";
import { AUTO_APPROVE_PROPOSAL_SUBMITTED } from "./write-approval";

type ProposalDetails = {
  kind: "manual-revision-experience-proposal";
  proposal: Omit<
    ManualRevisionExperienceProposalEventEnvelope["payload"],
    "sessionId" | "runId" | "toolCallId"
  >;
};

export function isManualRevisionExperienceProposal(
  value: unknown
): value is ProposalDetails {
  return (
    !!value &&
    typeof value === "object" &&
    "kind" in value &&
    value.kind === "manual-revision-experience-proposal"
  );
}

export function buildManualRevisionExperienceTool(
  reader: ManualRevisionReader,
  input: Pick<AgentRunInput, "promptLocale" | "writeApprovalMode">
) {
  const english = input.promptLocale === "en-US";
  const title = english ? "Distilled Experience" : "本书沉淀经验";
  const autoApprove = input.writeApprovalMode === "auto-approve";
  const parameters = Type.Object(
    {
      content: Type.String({
        minLength: 1,
        description: english
          ? "Complete merged Markdown for this book."
          : "合并后的本书沉淀经验完整 Markdown。"
      }),
      summary: Type.String({
        minLength: 1,
        maxLength: 1000,
        description: english
          ? "One sentence for the review card without file names or paths."
          : "审批卡的一句话摘要，不得包含文件名或路径。"
      }),
      source_record_ids: Type.Optional(
        Type.Array(Type.String({ pattern: "^mr_[A-Za-z0-9_-]{4,80}$" }), {
          description: english
            ? "Analyzed mr_... record ids."
            : "本次分析的 mr_... 记录 id。"
        })
      )
    },
    { additionalProperties: false }
  );
  return defineTool<typeof parameters, ProposalDetails>({
    name: "propose_distilled_experience",
    label: title,
    description: english
      ? "Read this book's existing Distilled Experience first, then propose the full merged text. Separate author reasons from observed patterns. Never use library_write for this."
      : "先读取本书已有沉淀经验，区分作者明示理由与对比观察，再提交增量合并后的完整经验提案。不得用 library_write 沉淀经验。",
    parameters,
    execute: async (_toolCallId, params, signal) => {
      const sourceRecordIds = [
        ...new Set(
          (params.source_record_ids ?? []).map((id) =>
            ManualRevisionRecordIdSchema.parse(id)
          )
        )
      ];
      const base = await reader.readExperience(signal);
      const summary = params.summary.trim().replace(/\s+/gu, " ");
      const safeSummary =
        !summary ||
        /[/\\]|manual-revisions|distilled-experience|\.md\b/iu.test(summary)
          ? english
            ? "Update this book's Distilled Experience."
            : "更新本书沉淀经验。"
          : summary;
      const text = autoApprove
        ? english
          ? "Distilled Experience submitted for auto-save. Continue without waiting or resubmitting."
          : AUTO_APPROVE_PROPOSAL_SUBMITTED
        : english
          ? "A Distilled Experience proposal card was created for user review."
          : "已生成「本书沉淀经验」提案卡，等待用户审阅。";
      return {
        content: [{ type: "text", text }],
        details: {
          kind: "manual-revision-experience-proposal",
          proposal: {
            workspace: base.workspace,
            bookId: base.bookId,
            title,
            summary: safeSummary,
            baseContent: base.content,
            ...(base.updatedAt ? { baseUpdatedAt: base.updatedAt } : {}),
            proposedContent: params.content,
            sourceRecordIds,
            autoApprove
          }
        }
      };
    }
  });
}

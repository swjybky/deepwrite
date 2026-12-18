import {
  parseWorkGraphToolDetails,
  type WorkGraphsApi
} from "@deepwrite/contracts/renderer";
import { isRecord, jsonClone } from "@deepwrite/shared";
import type { GraphApproval } from "../../types/conversation";

export function parseGraphApproval(value: unknown): GraphApproval | undefined {
  if (
    !isRecord(value) ||
    typeof value.toolCallId !== "string" ||
    !value.toolCallId
  )
    return;
  // 零 Zod 浅层校验：保持 Renderer 启动图无 Zod 运行时（深度校验在主进程命令边界）。
  const details = parseWorkGraphToolDetails(value.details);
  if (!details) return;
  const graphId =
    details.graphId ??
    (typeof value.graphId === "string" && /^graph_[\w-]+$/.test(value.graphId)
      ? value.graphId
      : undefined);
  const state =
    details.kind === "work-graph-patch-applied" || value.state === "saved"
      ? "saved"
      : value.state === "rejected"
        ? "rejected"
        : "waiting";
  return {
    toolCallId: value.toolCallId,
    details,
    state,
    ...(graphId ? { graphId } : {})
  };
}

export async function settleGraphApproval(
  card: GraphApproval,
  accept: boolean,
  api: Pick<WorkGraphsApi, "create" | "applyPatch">
) {
  if (
    card.state !== "waiting" ||
    card.details.kind !== "work-graph-patch-proposal"
  )
    return;
  if (!accept) {
    card.state = "rejected";
    return;
  }
  const {
    book,
    graphKind: kind,
    title,
    description,
    patch
  } = jsonClone(card.details);
  // Keep the created id on the conversation card when only the patch fails.
  card.graphId ??= (
    await api.create({
      book,
      kind,
      title,
      ...(description ? { description } : {})
    })
  ).id;
  await api.applyPatch({ book, graphId: card.graphId, patch });
  card.state = "saved";
}

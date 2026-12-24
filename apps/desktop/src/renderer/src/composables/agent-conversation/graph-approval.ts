import {
  WorkGraphToolDetailsSchema,
  type WorkGraphsApi
} from "@deepwrite/contracts/renderer";
import { isRecord, jsonClone } from "@deepwrite/shared";
import { deepwriteApi } from "../../api/deepwrite";
import { getErrorDetail } from "../../i18n/errors";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import type { GraphApproval } from "../../types/conversation";

export function isGraphConflictError(error: unknown): boolean {
  return /Graph changed|conflict/i.test(getErrorDetail(error) ?? "");
}

export function parseGraphApproval(value: unknown): GraphApproval | undefined {
  if (
    !isRecord(value) ||
    typeof value.toolCallId !== "string" ||
    !value.toolCallId
  )
    return;
  const parsed = WorkGraphToolDetailsSchema.safeParse(value.details);
  if (!parsed.success) return;
  const details = parsed.data;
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
        : value.state === "conflict"
          ? "conflict"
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
): Promise<"saved" | "rejected" | "conflict" | undefined> {
  if (
    card.state !== "waiting" ||
    card.details.kind !== "work-graph-patch-proposal"
  )
    return undefined;
  if (!accept) {
    card.state = "rejected";
    return "rejected";
  }
  const {
    book,
    graphKind: kind,
    title,
    description,
    expectedUpdatedAt,
    patch
  } = jsonClone(card.details);
  const existed = Boolean(card.details.graphId);
  // Keep the created id on the conversation card when only the patch fails.
  card.graphId ??= (
    await api.create({
      book,
      kind,
      title,
      ...(description ? { description } : {})
    })
  ).id;
  try {
    await api.applyPatch({
      book,
      graphId: card.graphId,
      patch,
      ...(existed && expectedUpdatedAt ? { expectedUpdatedAt } : {})
    });
  } catch (error) {
    if (isGraphConflictError(error)) {
      card.state = "conflict";
      return "conflict";
    }
    throw error;
  }
  card.state = "saved";
  return "saved";
}

/** Automatic saving accepts a card without its buttons. */
export async function saveGraphCard(card: GraphApproval): Promise<void> {
  await useWorkGraphStore().flushSave();
  await settleGraphApproval(card, true, deepwriteApi()!.workGraphs);
}

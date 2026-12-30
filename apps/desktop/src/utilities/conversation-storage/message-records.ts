import type {
  ConversationHistoryMessage,
  ConversationHistoryRecord
} from "@deepwrite/contracts";
import type { Statements } from "./schema";
import { JsonNodes, type ValueRef } from "./json-nodes";
import { compactLabel, textPreview } from "./text-preview";
import { MessageProjectionBudgetError } from "./errors";

export type MessageRow = {
  message_id: string;
  position: number;
  value_ref: string;
  byte_length: number;
};
const DETAIL_FIELDS = new Set([
  "thinking",
  "toolCalls",
  "processingSteps",
  "subagentRuns",
  "editProposals",
  "proposalOutcomes",
  "contextCompactions",
  "evaluationSnapshot"
]);
const IDENTITY_FIELDS = new Set(["id", "role", "createdAt", "runId", "status"]);

export class MessageRecords {
  constructor(
    private readonly sql: Statements,
    readonly nodes: JsonNodes
  ) {}

  find(
    key: string,
    sessionId: string,
    messageId: string
  ): MessageRow | undefined {
    return this.sql
      .get(
        "SELECT message_id, position, value_ref, byte_length FROM messages WHERE scope_key = ? AND session_id = ? AND message_id = ?"
      )
      .get(key, sessionId, messageId) as MessageRow | undefined;
  }

  ref(row: MessageRow): ValueRef {
    return JSON.parse(row.value_ref) as ValueRef;
  }

  private scalar(ref: ValueRef, path: (string | number)[]): string {
    const value = this.nodes.get(ref, path);
    return value && "value" in value && typeof value.value === "string"
      ? value.value
      : "";
  }

  save(
    key: string,
    sessionId: string,
    messageId: string,
    position: number,
    ref: ValueRef,
    mode: "upsert" | "patch" = "upsert"
  ): void {
    const role = this.scalar(ref, ["role"]);
    const running = this.scalar(ref, ["status"]) === "streaming";
    const content = this.nodes.get(ref, ["content"]);
    const preview = content ? this.preview(content) : "";
    const proposals = this.nodes.get(ref, ["editProposals"]);
    let pending = false;
    let reviewing = false;
    if (proposals && "node" in proposals) {
      const array = this.nodes.node(proposals.node);
      if (array.kind === "array")
        for (const proposal of array.entries) {
          const status = this.scalar(proposal, ["status"]);
          const discarding =
            this.scalar(proposal, ["discardState", "status"]) === "discarding";
          pending ||= ["pending", "accepting"].includes(status) || discarding;
          reviewing ||= status === "accepting" || discarding;
        }
    }
    const identity = [key, sessionId, messageId, position] as const;
    const value = [JSON.stringify(ref), ref.bytes] as const;
    const review = [pending ? 1 : 0, reviewing ? 1 : 0] as const;
    if (mode === "patch") {
      // SQLite maintains indexes for columns in SET even when their values don't change.
      const unchanged = this.sql
        .get(
          `UPDATE messages SET value_ref = ?, byte_length = ?
           WHERE scope_key = ? AND session_id = ? AND message_id = ? AND position = ?
             AND role = ? AND preview = ? AND running = ? AND pending = ? AND reviewing = ?`
        )
        .run(...value, ...identity, role, preview, running ? 1 : 0, ...review);
      if (unchanged.changes) return;

      if (running) {
        const streamed = this.sql
          .get(
            `UPDATE messages SET value_ref = ?, byte_length = ?, preview = ?, pending = ?, reviewing = ?
             WHERE scope_key = ? AND session_id = ? AND message_id = ? AND position = ? AND role = ? AND running = 1`
          )
          .run(...value, preview, ...review, ...identity, role);
        if (streamed.changes) return;
      }
    }
    this.sql
      .get(
        "INSERT INTO messages(scope_key, session_id, message_id, position, value_ref, byte_length, role, preview, running, pending, reviewing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope_key, session_id, message_id) DO UPDATE SET position = excluded.position, value_ref = excluded.value_ref, byte_length = excluded.byte_length, role = excluded.role, preview = excluded.preview, running = excluded.running, pending = excluded.pending, reviewing = excluded.reviewing"
      )
      .run(...identity, ...value, role, preview, running ? 1 : 0, ...review);
  }

  preview(ref: ValueRef): string {
    return compactLabel(textPreview(this.nodes, ref), 300);
  }

  remove(key: string, sessionId: string, messageId: string): boolean {
    const row = this.find(key, sessionId, messageId);
    if (!row) return false;
    this.nodes.destroy(this.ref(row));
    this.sql
      .get(
        "DELETE FROM messages WHERE scope_key = ? AND session_id = ? AND message_id = ?"
      )
      .run(key, sessionId, messageId);
    return true;
  }

  project(
    row: MessageRow,
    maxBytes: number,
    inlineEmptyToolCalls?: boolean
  ): { message: ConversationHistoryMessage; projectedBytes: number } {
    const ref = this.ref(row);
    if (!("node" in ref))
      throw new Error("Conversation message is not an object.");
    const node = this.nodes.node(ref.node);
    if (node.kind !== "object")
      throw new Error("Conversation message is not an object.");
    // Identity must survive both small page budgets and root-detail fallback.
    // Read it first so an earlier large field cannot consume its allowance.
    const identity: ConversationHistoryRecord = {};
    for (const [key, child] of node.entries) {
      if (!IDENTITY_FIELDS.has(key)) continue;
      if (child.bytes > maxBytes)
        throw new MessageProjectionBudgetError(
          "Conversation message identity exceeds the page budget."
        );
      identity[key] = this.nodes.read(child);
    }
    const value: ConversationHistoryRecord = { ...identity };
    const details: ConversationHistoryMessage["details"] = [];
    let emptyToolCallsIndex = -1;
    let remaining = Math.max(
      0,
      maxBytes - 1024 - Buffer.byteLength(JSON.stringify(identity))
    );
    for (const [key, child] of node.entries) {
      if (IDENTITY_FIELDS.has(key)) continue;
      if (DETAIL_FIELDS.has(key) || child.bytes > remaining) {
        let text: boolean;
        if ("value" in child) text = typeof child.value === "string";
        else {
          const detail = this.nodes.node(child.node);
          text = detail.kind === "text";
          if (
            inlineEmptyToolCalls === true &&
            key === "toolCalls" &&
            identity.role === "assistant" &&
            identity.status === "completed" &&
            child.bytes === 2 &&
            child.chars === 2 &&
            detail.kind === "array" &&
            Array.isArray(detail.entries) &&
            detail.entries.length === 0
          )
            emptyToolCallsIndex = details.length;
        }
        details.push({
          path: [key],
          byteLength: child.bytes,
          encoding: text ? "text" : "json"
        });
      } else {
        Object.defineProperty(value, key, {
          value: this.nodes.read(child),
          enumerable: true,
          writable: true,
          configurable: true
        });
        remaining -= child.bytes + Buffer.byteLength(JSON.stringify(key)) + 1;
      }
    }
    const result: ConversationHistoryMessage = {
      messageId: row.message_id,
      position: row.position,
      value,
      details,
      byteLength: row.byte_length
    };
    const content = this.nodes.get(ref, ["content"]);
    const preview = content ? this.preview(content) : "";
    if (details.some((detail) => detail.path[0] === "content"))
      result.preview = preview;
    let projectedBytes = Buffer.byteLength(JSON.stringify(result));
    if (projectedBytes > maxBytes) {
      result.value = identity;
      result.preview = preview;
      result.details = [{ path: [], encoding: "json", byteLength: ref.bytes }];
      projectedBytes = Buffer.byteLength(JSON.stringify(result));
      if (projectedBytes > maxBytes) {
        result.preview = "";
        const available = Math.max(
          0,
          maxBytes - Buffer.byteLength(JSON.stringify(result))
        );
        // Six bytes per UTF-16 unit also covers JSON escapes and lone surrogates.
        const length = Math.floor(available / 6);
        result.preview = length ? compactLabel(preview, length) : "";
        projectedBytes = Buffer.byteLength(JSON.stringify(result));
      }
    } else if (
      emptyToolCallsIndex >= 0 &&
      details.every(
        ({ path }, index) =>
          index === emptyToolCallsIndex || path[0] !== "toolCalls"
      ) &&
      details.some(
        ({ path }, index) =>
          index > emptyToolCallsIndex && path[0] === "processingSteps"
      )
    ) {
      // A later step read still checks the revision. Keep the original charge
      // so the saved bytes cannot change fallback or pagination for later rows.
      value.toolCalls = [];
      details.splice(emptyToolCallsIndex, 1);
    }
    return { message: result, projectedBytes };
  }
}

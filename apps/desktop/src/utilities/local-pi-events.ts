import { record } from "./antigravity-permission";
import { createJsonlTail } from "./jsonl-tail";
import type { LocalSdkRun } from "./local-agent-sdk";

type Child = {
  id: string;
  agent: string;
  task: string;
  tools: number;
  current?: string;
  readTranscript?: ReturnType<typeof createJsonlTail>;
  said?: string;
};
const rows = (input: unknown) =>
  Array.isArray(input) ? input.map(record) : [];
const text = (value: unknown) => (typeof value === "string" ? value : "");
// The renderer classifies verbs in the tool name. "deepwrite" in the server
// prefix would make even list and read look like writes.
const memberTool = (value: unknown) =>
  text(value).replace(/^mcp__deepwrite_(?:member|files)__/u, "");
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : 0;

/** Parallel tasks report under `workflowChildren` as task-1, task-2 and so on. */
const progressRows = (
  details: Record<string, unknown>
): Record<string, unknown>[] =>
  details.progress
    ? rows(details.progress)
    : rows(record(details.workflowChildren).children).map((child) => ({
        ...child,
        index: Number(/^task-(\d+)$/u.exec(text(child.childId))?.[1]) - 1
      }));

export class PiAuthError extends Error {}

export function piEvents(run: LocalSdkRun) {
  const roles = new Set(run.members.map((member) => member.nativeName));
  const active = new Map<string, Child[]>();
  let failed = false;
  let authError = false;
  let replied = false;

  // Progress rows leave out prose, but name the child's session file, which
  // also has each tool call.
  function syncTranscript(child: Child, item: Record<string, unknown>) {
    const path = text(item.sessionFile);
    if (path) child.readTranscript ??= createJsonlTail(path);
    for (const entry of child.readTranscript?.() ?? []) {
      const message = record(entry.message);
      if (message.role === "toolResult")
        run.memberToolCompleted?.(
          child.id,
          text(message.toolCallId),
          message.isError === true
        );
      if (message.role !== "assistant") continue;
      for (const block of rows(message.content)) {
        const thinking = text(block.thinking).trim();
        if (thinking) run.memberThinking?.(child.id, thinking);
        if (block.type === "toolCall")
          run.memberToolStarted?.(
            child.id,
            text(block.id),
            memberTool(block.name)
          );
        const said = text(block.text).trim();
        if (!said) continue;
        child.said = said;
        run.memberMessage?.(child.id, said);
      }
    }
  }
  function close(
    child: Child,
    status: "completed" | "error" | "aborted",
    summary = ""
  ) {
    if (child.current)
      run.memberToolCompleted?.(
        child.id,
        child.current,
        status !== "completed"
      );
    syncTranscript(child, {});
    if (status === "completed" && summary.trim() !== child.said)
      run.memberMessage?.(child.id, summary);
    run.memberCompleted?.(child.id, summary, status);
  }

  // Progress is a rolling snapshot. Emit each observed tool only once,
  // including fast calls already finished when the first update arrives.
  function toolProgress(child: Child, item: Record<string, unknown>) {
    const current = memberTool(item.currentTool);
    const total = count(item.toolCount);
    const finished = total - (current ? 1 : 0);
    if (child.current && finished >= child.tools) {
      run.memberToolCompleted?.(
        child.id,
        child.current,
        Boolean(item.failedTool)
      );
      delete child.current;
    }
    const recent = rows(item.recentTools);
    for (const [index, row] of recent.entries()) {
      const sequence = finished - recent.length + index + 1;
      const name = memberTool(row.tool);
      if (!name || sequence <= child.tools) continue;
      const key = child.id + "-tool-" + sequence;
      run.memberToolStarted?.(child.id, key, name);
      run.memberToolCompleted?.(
        child.id,
        key,
        name === memberTool(item.failedTool)
      );
      child.tools = sequence;
    }
    if (current && total > child.tools) {
      child.current = child.id + "-tool-" + total;
      child.tools = total;
      run.memberToolStarted?.(child.id, child.current, current);
    }
  }
  function team(frame: Record<string, unknown>) {
    const key = text(frame.toolCallId);
    if (!key) return;
    if (frame.type === "tool_execution_start") {
      if (active.has(key)) return;
      const args = record(frame.args);
      const tasks = args.tasks ?? args.chain ?? record(args.options).chain;
      const children = (Array.isArray(tasks) ? rows(tasks) : [args]).flatMap(
        ({ agent, task }, index) => {
          if (typeof agent !== "string" || !roles.has(agent)) return [];
          const child = {
            id: key + "-" + index,
            agent,
            task: text(task),
            tools: 0
          };
          run.memberStarted?.(child.id, agent, child.task);
          return [child];
        }
      );
      active.set(key, children);
      return;
    }
    const children = active.get(key);
    if (!children) return;
    const end = frame.type === "tool_execution_end";
    const result = record(end ? frame.result : frame.partialResult);
    const details = record(result.details);
    const updates = end ? rows(details.results) : progressRows(details);
    const handled = new Set<Child>();
    for (const [position, item] of updates.entries()) {
      const indexed =
        children[typeof item.index === "number" ? item.index : position];
      const child =
        indexed &&
        indexed.agent === (item.agent ?? indexed.agent) &&
        !handled.has(indexed)
          ? indexed
          : children.find((c) => c.agent === item.agent && !handled.has(c));
      if (!child) continue;
      handled.add(child);
      const task = text(item.task);
      if (task && task !== "[prompt redacted]" && task !== child.task) {
        child.task = task;
        run.memberTaskUpdated?.(child.id, task, child.agent);
      }
      if (end) {
        const usage = record(item.usage);
        if (item.usage)
          run.memberUsage?.(child.id, count(usage.input), count(usage.output));
        const summary =
          text(item.finalOutput) ||
          text(item.output) ||
          (children.length === 1 && !frame.isError && item.exitCode === 0
            ? rows(result.content)
                .map((entry) => text(entry.text))
                .join("\n")
            : "");
        const status =
          item.interrupted || item.stopped || item.timedOut
            ? "aborted"
            : item.exitCode === 0 &&
                !(children.length === 1 && frame.isError) &&
                !item.detached &&
                !item.error &&
                !item.outputPartial &&
                summary.trim()
              ? "completed"
              : "error";
        close(child, status, summary);
        continue;
      }
      // recentOutput mixes tool payloads, incomplete coding reports and
      // assistant prose, so take the member's words from its session file.
      syncTranscript(child, item);
      if (!child.readTranscript) toolProgress(child, item);
    }
    if (end) {
      for (const child of children)
        if (!handled.has(child)) close(child, "error");
      active.delete(key);
    }
  }
  return {
    event(frame: Record<string, unknown>) {
      if (frame.toolName === "subagent") team(frame);
      if (frame.type === "message_update") {
        const update = record(frame.assistantMessageEvent);
        if (update.type === "text_delta" && typeof update.delta === "string")
          run.text(update.delta);
      }
      if (frame.type !== "message_end") return;
      const message = record(frame.message);
      if (message.role !== "assistant") return;
      replied = true;
      failed =
        message.stopReason === "error" || message.stopReason === "aborted";
      authError =
        failed &&
        /\b401\b|unauthorized|invalid[_ ]grant|refresh token|not authenticated|sign in again/iu.test(
          text(message.errorMessage)
        );
      const usage = record(message.usage);
      if (message.usage) run.usage(count(usage.input), count(usage.output));
    },
    finish() {
      if (authError) throw new PiAuthError();
      if (!replied || failed || active.size)
        throw new Error("Incomplete Pi turn.");
    },
    dispose() {
      for (const list of active.values())
        for (const child of list)
          close(child, run.signal.aborted ? "aborted" : "error");
      active.clear();
    }
  };
}

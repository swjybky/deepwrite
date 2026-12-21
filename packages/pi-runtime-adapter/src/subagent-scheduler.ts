import type {
  SubagentTaskOutcome,
  SubagentTaskRequest
} from "./subagent-types";

/** Summary of a finished dependency, handed to the task that waited for it. */
export interface SubagentHandoff {
  key: string;
  name: string;
  summary: string;
}

export interface RunSubagentTasksOptions {
  tasks: readonly SubagentTaskRequest[];
  maxConcurrency: number;
  signal?: AbortSignal;
  runTask(
    request: SubagentTaskRequest,
    handoffs: readonly SubagentHandoff[]
  ): Promise<SubagentTaskOutcome>;
  /** Reports a task that will never start (`skipped` or `aborted`). */
  settleUnstarted(
    request: SubagentTaskRequest,
    outcome: SubagentTaskOutcome
  ): void;
  /**
   * When consecutive completed/failed tasks match this predicate (threshold 2),
   * remaining tasks in the batch degrade to serial execution (concurrency 1)
   * without changing `dependsOn` semantics.
   */
  shouldDegradeConcurrency?(outcome: SubagentTaskOutcome): boolean;
  onConcurrencyDegraded?(maxConcurrency: number): void;
}

function failedExplicitDependency(
  request: SubagentTaskRequest,
  outcomes: ReadonlyMap<string, SubagentTaskOutcome>
): string | undefined {
  return request.dependsOn.find(
    (key) => outcomes.has(key) && outcomes.get(key)!.status !== "completed"
  );
}

/**
 * Runs a validated task list. A task starts when every dependency finished and
 * fewer than `maxConcurrency` tasks run; an exclusive task also waits for the
 * running ones to end and keeps later tasks from starting until it ends. A
 * failed dependency skips its dependents.
 */
export async function runSubagentTasks(
  options: RunSubagentTasksOptions
): Promise<Map<string, SubagentTaskOutcome>> {
  const { tasks, maxConcurrency, signal } = options;
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  const outcomes = new Map<string, SubagentTaskOutcome>();
  const pending = [...tasks];
  const running = new Map<string, Promise<void>>();
  let effectiveMaxConcurrency = Math.max(1, maxConcurrency);
  let consecutiveDegradeHits = 0;

  const settle = (
    request: SubagentTaskRequest,
    outcome: SubagentTaskOutcome
  ): void => {
    pending.splice(pending.indexOf(request), 1);
    outcomes.set(request.key, outcome);
    options.settleUnstarted(request, outcome);
  };

  const start = (request: SubagentTaskRequest): void => {
    pending.splice(pending.indexOf(request), 1);
    const handoffs = request.dependsOn.flatMap((key) => {
      const outcome = outcomes.get(key);
      return outcome?.status === "completed"
        ? [
            {
              key,
              name: byKey.get(key)!.definition.name,
              summary: outcome.summary
            }
          ]
        : [];
    });
    const finished = options
      .runTask(request, handoffs)
      .catch((error: unknown): SubagentTaskOutcome => ({
        status: signal?.aborted ? "aborted" : "error",
        summary: `子智能体执行失败：${error instanceof Error ? error.message : String(error)}`
      }))
      .then((outcome) => {
        outcomes.set(request.key, outcome);
        running.delete(request.key);
        if (options.shouldDegradeConcurrency?.(outcome)) {
          consecutiveDegradeHits += 1;
          if (consecutiveDegradeHits >= 2 && effectiveMaxConcurrency > 1) {
            effectiveMaxConcurrency = 1;
            options.onConcurrencyDegraded?.(effectiveMaxConcurrency);
          }
        } else {
          consecutiveDegradeHits = 0;
        }
      });
    running.set(request.key, finished);
  };

  /** One scheduling decision; false when the task must keep waiting. */
  const advance = (request: SubagentTaskRequest): boolean => {
    if (signal?.aborted) {
      settle(request, {
        status: "aborted",
        summary: "主智能体运行已中止，该子任务未启动。"
      });
      return true;
    }
    const failed = failedExplicitDependency(request, outcomes);
    if (failed) {
      settle(request, {
        status: "skipped",
        summary: `前置任务 ${failed} 没有完成，该子任务已跳过。`
      });
      return true;
    }
    if (!request.dependsOn.every((key) => outcomes.has(key))) return false;
    if (running.size >= effectiveMaxConcurrency) return false;
    const blockedByExclusive =
      running.size > 0 &&
      (request.exclusive ||
        [...running.keys()].some((key) => byKey.get(key)!.exclusive));
    if (blockedByExclusive) return false;
    start(request);
    return true;
  };

  while (pending.length > 0 || running.size > 0) {
    // Repeat until stable: a skip can unblock a task listed before it.
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const request of [...pending]) {
        if (advance(request)) progressed = true;
      }
    }
    if (running.size > 0) {
      await Promise.race(running.values());
    } else if (pending.length > 0) {
      // Validation rejects cycles; this only guards against a stuck loop.
      for (const request of [...pending]) {
        settle(request, {
          status: "skipped",
          summary: "依赖关系无法满足，该子任务已跳过。"
        });
      }
    }
  }
  return outcomes;
}

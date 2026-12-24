import type { FinishTurn } from "@earendil-works/pi-agent-core";

/** Bounds a child whose tool calls stopped getting anywhere. */
export interface SubagentTurnLimits {
  /** Turns in a row in which every tool call failed. */
  failedTurns: number;
  /** Turns with tool calls in the whole run. */
  toolTurns: number;
}

/** The user reads this; the rest of a tool error is advice for the model. */
const LAST_ERROR_LINES = 2;
const LAST_ERROR_MAX_LENGTH = 160;

/** Ends the run between turns, so no request is cut off and paid for twice. */
export function createSubagentLoopGuard(limits: SubagentTurnLimits) {
  let toolTurns = 0;
  let failedTurns = 0;
  let message: string | undefined;
  const finishTurn: FinishTurn = ({ toolResults }) => {
    if (!toolResults.length) return undefined;
    toolTurns += 1;
    failedTurns = toolResults.every(({ isError }) => isError)
      ? failedTurns + 1
      : 0;
    if (failedTurns >= limits.failedTurns) {
      const lastError = toolResults
        .at(-1)!
        .content.flatMap((item) => (item.type === "text" ? [item.text] : []))
        .join("\n")
        .split("\n", LAST_ERROR_LINES)
        .join("\n")
        .slice(0, LAST_ERROR_MAX_LENGTH);
      message = `子智能体连续 ${failedTurns} 轮工具调用全部失败，已提前停止；此前保存的内容不受影响。最后一次错误：${lastError}`;
    } else if (toolTurns >= limits.toolTurns)
      message = `子智能体已调用工具 ${toolTurns} 轮仍未结束，已提前停止；此前保存的内容不受影响。`;
    return message ? { action: "end" } : undefined;
  };
  return { finishTurn, stopMessage: () => message };
}

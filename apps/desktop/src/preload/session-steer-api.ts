import type {
  SessionSteerAcceptedPayload,
  SessionSteerCommandPayload
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export async function steer(
  payload: SessionSteerCommandPayload
): Promise<SessionSteerAcceptedPayload> {
  const accepted = await callCommand<SessionSteerAcceptedPayload>(
    "session.steer",
    payload,
    {
      sessionId: payload.sessionId,
      runId: payload.runId
    },
    "cmd_steer"
  );
  if (
    accepted.sessionId !== payload.sessionId ||
    accepted.runId !== payload.runId ||
    accepted.steerId !== payload.steerId
  ) {
    throw new Error("Steering acceptance does not match the request.");
  }
  return accepted;
}

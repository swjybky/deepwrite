import { ExternalControlError } from "../../external-control/errors";

import type { TunnelIdentity } from "../tunnel/frame";

export interface RemoteCallContext {
  auth: TunnelIdentity;
  epoch: string;
  traceId: string;
  deadline: number;
}

export type RemoteInvoke = (
  context: RemoteCallContext,
  tool: string,
  args: Record<string, unknown>,
  signal: AbortSignal
) => Promise<unknown>;

export function grantKey(
  auth: Pick<TunnelIdentity, "tenantId" | "deviceId" | "subjectId" | "grantId">
): string {
  return JSON.stringify([
    auth.tenantId,
    auth.deviceId,
    auth.subjectId,
    auth.grantId
  ]);
}

export async function whileActive<T>(
  signal: AbortSignal,
  work: () => Promise<T>
): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () =>
      reject(
        new ExternalControlError("external.not_ready", "Request cancelled.")
      );
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([cancelled, work()]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

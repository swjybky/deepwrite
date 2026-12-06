import type { ExternalControlErrorCode } from "@deepwrite/contracts/external-control";
import type { RemoteCallContext } from "./handler/types";
import type { RestartPermit } from "./handoff";
import type { TunnelState } from "./tunnel/connector";
import type { RevokeHeader } from "./tunnel/frame";

export type RequestToMain =
  | { kind: "ticket" }
  | { kind: "authorize"; context: RemoteCallContext }
  | {
      kind: "invoke";
      context: RemoteCallContext;
      tool: string;
      args: Record<string, unknown>;
    }
  | { kind: "revoke"; frame: RevokeHeader };

export type ToMain =
  | { kind: "streamClosed"; traceId: string; outcome: "returned" | "unknown" }
  | { kind: "request"; id: string; request: RequestToMain }
  | { kind: "cancel"; id: string }
  | { kind: "state"; state: TunnelState }
  | { kind: "prepared"; traceId: string; endpoint: string }
  | { kind: "closedGrant"; id: string };

export type ToConnector =
  | { kind: "start"; origin: string; deviceId: string; desktopVersion: string }
  | {
      kind: "reply";
      id: string;
      value?: unknown;
      error?: { code: ExternalControlErrorCode; message: string };
    }
  | { kind: "closeGrant"; id: string; grantId: string }
  | { kind: "prepare"; permit: RestartPermit }
  | { kind: "cancelRestart" }
  | { kind: "detach"; traceId: string }
  | {
      kind: "successor";
      traceId: string;
      pid: number;
      rendererReady: boolean;
      appVersion: string;
    }
  | { kind: "stop"; graceMs: number };

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

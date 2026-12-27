export type { LocalAgentProbe } from "@deepwrite/contracts";

export interface LocalSdkContext {
  executable: string;
  version: string;
  cwd: string;
  tmp: string;
  env: Record<string, string>;
  signal: AbortSignal;
}

export interface LocalSdkRun extends LocalSdkContext {
  piSubagentsPath?: string | undefined;
  copies?: ReturnType<typeof import("./local-pi-copies").piCopyTools>;
  model: string;
  thoughtLevel?: string | undefined;
  identity: string;
  /** What the agent does not already load from its folder in the book. */
  rules: string;
  /** Skills in that folder, by name. */
  skills: readonly string[];
  prompt: string;
  members: Array<{
    nativeName: string;
    description: string;
    prompt: string;
    tools: "full" | "read" | "none";
  }>;
  bridgeCommand: string;
  bridgeEntry: string;
  tools: readonly {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }[];
  call(
    name: string,
    args: unknown,
    caller?: "main" | { agentId: string }
  ): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;
  text(delta: string): void;
  memberStarted?(id: string, nativeName: string, task: string): void;
  memberTaskUpdated?(id: string, task: string, nativeName?: string): void;
  memberMessage?(id: string, delta: string): void;
  memberThinking?(id: string, delta: string): void;
  memberToolStarted?(id: string, callId: string, name: string): void;
  memberToolCompleted?(id: string, callId: string, failed: boolean): void;
  memberUsage?(id: string, input: number, output: number): void;
  memberCompleted?(
    id: string,
    summary: string,
    status: "completed" | "error" | "aborted"
  ): void;
  usage(input: number, output: number): void;
}

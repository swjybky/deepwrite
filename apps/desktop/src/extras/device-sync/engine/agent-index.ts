import {
  syncIssueMessage,
  syncProgressTitle
} from "../../../localization/sync-display-text";
import {
  isAgentSyncItem,
  stableSyncJson,
  syncCommitSchema,
  syncKey,
  type SyncCommit,
  type SyncIssue,
  type LoadedSyncDevice,
  type SyncRuntime,
  type SyncTransport
} from "@deepwrite/contracts";

// v1 clients strictly validate every item kind. Reserve a non-device receipt for
// the digest of an immutable agent index. The same atomic head covers both lists.
export const AGENT_INDEX = "__deepwrite_agents_v1__";

export class AgentIndexWriteError extends Error {}

export function agentIndexIssues(devices: LoadedSyncDevice[]): SyncIssue[] {
  if (!devices.some(({ commit }) => commit.receipts[AGENT_INDEX])) return [];
  return [
    {
      key: "__agents__",
      ...syncProgressTitle("agentScope"),
      token: "",
      reason: "failed",
      ...syncIssueMessage("agentIndexReadFailed"),
      paths: [],
      local: null,
      versions: []
    }
  ];
}

export function withoutAgentChanges(
  commit: SyncCommit,
  previous?: SyncCommit
): SyncCommit {
  // An unavailable extension must not acknowledge or replace a remote team.
  const items = Object.fromEntries([
    ...Object.entries(commit.items).filter(
      ([, item]) => !isAgentSyncItem(item)
    ),
    ...Object.entries(previous?.items ?? {}).filter(([, item]) =>
      isAgentSyncItem(item)
    )
  ]);
  return { ...commit, items, receipts: previous?.receipts ?? {} };
}

export async function splitAgentIndex(
  commit: SyncCommit,
  transport: SyncTransport,
  runtime: SyncRuntime,
  signal?: AbortSignal,
  previous?: SyncCommit
): Promise<SyncCommit> {
  const entries = Object.entries(commit.items);
  const agents = entries.filter(([, revision]) => isAgentSyncItem(revision));
  if (!agents.length) return commit;
  const items = Object.fromEntries(agents);
  const text = stableSyncJson({
    schemaVersion: 1,
    spaceId: commit.spaceId,
    deviceId: commit.deviceId,
    items
  });
  const digest = runtime.hash(text);
  const dir = `spaces/${commit.spaceId}/devices/${commit.deviceId}/agents`;
  const path = `${dir}/${digest}.json`;
  const known =
    previous &&
    previous.spaceId === commit.spaceId &&
    previous.deviceId === commit.deviceId &&
    stableSyncJson(
      Object.fromEntries(
        Object.entries(previous.items).filter(([, item]) =>
          isAgentSyncItem(item)
        )
      )
    ) === stableSyncJson(items);
  if (!known) {
    try {
      await transport.mkdir(dir, signal);
      await transport.put(path, text, signal);
      if ((await transport.get(path, signal)) !== text)
        throw new AgentIndexWriteError();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new AgentIndexWriteError("同步团队索引写入校验失败。");
    }
  }
  return {
    ...commit,
    items: Object.fromEntries(entries.filter(([, r]) => !isAgentSyncItem(r))),
    receipts: { ...commit.receipts, [AGENT_INDEX]: digest }
  };
}

export async function loadAgentIndex(
  commit: SyncCommit,
  directory: string,
  transport: SyncTransport,
  runtime: SyncRuntime,
  signal?: AbortSignal
): Promise<SyncCommit> {
  const { [AGENT_INDEX]: digest, ...receipts } = commit.receipts;
  if (!digest) return commit;
  try {
    const text = await transport.get(
      `${directory}/agents/${digest}.json`,
      signal
    );
    if (!text || runtime.hash(text) !== digest) return commit;
    const data: unknown = JSON.parse(text);
    if (
      !data ||
      typeof data !== "object" ||
      !("spaceId" in data) ||
      data.spaceId !== commit.spaceId ||
      !("deviceId" in data) ||
      data.deviceId !== commit.deviceId ||
      !("items" in data) ||
      !("schemaVersion" in data) ||
      data.schemaVersion !== 1
    )
      return commit;
    const items = syncCommitSchema.shape.items.parse(data.items);
    if (
      !Object.keys(items).length ||
      Object.entries(items).some(
        ([key, r]) => !isAgentSyncItem(r) || key !== syncKey(r)
      )
    )
      return commit;
    return { ...commit, receipts, items: { ...commit.items, ...items } };
  } catch (error) {
    if (signal?.aborted) throw error;
    // Retaining the marker prevents an incomplete inventory becoming deletes.
    return commit;
  }
}

import {
  isDeviceLocalSyncKey,
  stableSyncJson,
  syncConfigSchema,
  syncJoinCodeSchema,
  type SyncConfig,
  type SyncCredentialProvider,
  type SyncMetadata,
  type SyncRemotePort,
  type SyncServiceOptions
} from "@deepwrite/contracts";
import { SyncRemote } from "./remote";

export function credentialProviderFor(
  config: SyncConfig | null | undefined
): SyncCredentialProvider {
  return config?.provider === "official" ? "official" : "webdav";
}

/** Drops what clients that still synchronized these settings recorded here. */
function withoutDeviceLocalItems(
  metadata: SyncMetadata | null
): SyncMetadata | null {
  if (
    !metadata ||
    ![
      ...Object.keys(metadata.baselines),
      ...metadata.history.map((entry) => entry.key),
      ...metadata.pendingIssues.map((issue) => issue.key)
    ].some(isDeviceLocalSyncKey)
  )
    return metadata;
  const shared = <T extends { key: string }>(entries: T[]) =>
    entries.filter(({ key }) => !isDeviceLocalSyncKey(key));
  return {
    ...metadata,
    baselines: Object.fromEntries(
      Object.entries(metadata.baselines).filter(
        ([key]) => !isDeviceLocalSyncKey(key)
      )
    ),
    history: shared(metadata.history),
    pendingIssues: shared(metadata.pendingIssues)
  };
}

export async function loadSyncMetadata(
  options: SyncServiceOptions
): Promise<SyncMetadata> {
  // The store validates what it reads from disk; parsing again would copy the whole state per read.
  const stored = withoutDeviceLocalItems(await options.metadata.read());
  if (stored) {
    // Older clients synchronized built-in libraries. Keep their published revision
    // while adopting the same local baseline as a fresh client that skips them.
    const migrated = Object.entries(stored.baselines).filter(
      ([, baseline]) =>
        baseline.item &&
        options.workspace.supportsItem?.(baseline.item) === false
    );
    if (!migrated.length) return stored;
    const baselines = { ...stored.baselines };
    for (const [key, { revision }] of migrated)
      baselines[key] = { revision, item: null };
    return { ...stored, baselines };
  }
  const value: SyncMetadata = {
    schemaVersion: 1,
    deviceId: options.runtime.id(),
    config: null,
    baselines: {},
    ancestors: {},
    published: null,
    history: [],
    lastSuccessAt: null,
    firstSyncConfirmed: false,
    lastCheckedAt: null,
    devices: [],
    pendingIssues: []
  };
  await options.metadata.write(value);
  return value;
}
export async function connectedSyncRemote(
  options: SyncServiceOptions,
  config: SyncConfig,
  signal?: AbortSignal,
  extra?: {
    forceFullSnapshot?: boolean | undefined;
    autoSync?: boolean | undefined;
    noPushBack?: boolean | undefined;
  }
): Promise<SyncRemotePort> {
  const provider = credentialProviderFor(config);
  const credential = await options.credentials.get(provider);
  if (!credential) {
    throw new Error(
      provider === "official"
        ? "官方同步登录已失效，请重新登录官方小站。"
        : "请在连接设置中重新填写应用密码。"
    );
  }
  if (config.provider === "official") {
    if (!options.remote) {
      throw new Error("官方同步服务暂时不可用，请稍后重试。");
    }
    return options.remote(config, credential, signal, extra);
  }
  return new SyncRemote(
    options.transport(config, credential),
    options.runtime,
    signal
  );
}
export async function connectSync(
  options: SyncServiceOptions,
  input: SyncConfig,
  password: string,
  signal?: AbortSignal
) {
  const config = syncConfigSchema.parse(input);
  if (config.provider === "official") {
    throw new Error("请先登录官方小站账号后再开启官方同步。");
  }
  const metadata = await loadSyncMetadata(options);
  const prevWebdav =
    metadata.config && metadata.config.provider !== "official"
      ? metadata.config
      : null;
  const sameAccount =
    prevWebdav &&
    prevWebdav.endpoint === config.endpoint &&
    prevWebdav.username === config.username;
  const credential =
    password || (sameAccount ? await options.credentials.get("webdav") : null);
  if (!credential) throw new Error("请填写应用密码。");
  const transport = options.transport(config, credential);
  await transport.test(signal);
  const remote = new SyncRemote(transport, options.runtime, signal);
  const spaces = await remote.spaces();
  signal?.throwIfAborted();
  const previousPassword = await options.credentials.get("webdav");
  const sameSpace =
    prevWebdav &&
    prevWebdav.endpoint === config.endpoint &&
    prevWebdav.username === config.username &&
    prevWebdav.directory === config.directory &&
    prevWebdav.spaceId === config.spaceId;
  await options.credentials.set(credential, "webdav");
  try {
    await options.metadata.write({
      ...metadata,
      config,
      ...(sameSpace
        ? {}
        : {
            baselines: {},
            ancestors: {},
            published: null,
            firstSyncConfirmed: false,
            lastSuccessAt: null,
            devices: [],
            pendingIssues: [],
            lastCheckedAt: null
          })
    });
  } catch (error) {
    if (previousPassword)
      await options.credentials.set(previousPassword, "webdav");
    else await options.credentials.delete("webdav");
    throw error;
  }
  return spaces;
}
export function syncJoinCode(config: SyncConfig): string {
  if (config.provider === "official") {
    throw new Error(
      "官方同步无需接入码，在另一台设备登录同一官方小站账号即可自动同步。"
    );
  }
  if (!config.spaceId) throw new Error("请先建立或加入同步空间。");
  const { provider, endpoint, username, directory, spaceId } = config;
  return stableSyncJson(
    syncJoinCodeSchema.parse({
      schemaVersion: 1,
      kind: "deepwrite.sync.join",
      config: { provider, endpoint, username, directory, spaceId }
    })
  );
}

export async function configureSync(
  options: SyncServiceOptions,
  metadata: SyncMetadata,
  input: SyncConfig
): Promise<SyncConfig> {
  const config = syncConfigSchema.parse(input);
  if (config.provider === "official") {
    if (
      !metadata.config ||
      metadata.config.provider !== "official" ||
      metadata.config.spaceId !== config.spaceId ||
      metadata.config.endpoint !== config.endpoint
    ) {
      throw new Error("修改连接请重新验证网盘。");
    }
    await options.metadata.write({ ...metadata, config });
    return config;
  }
  if (
    !metadata.config ||
    metadata.config.provider === "official" ||
    !["endpoint", "username", "directory", "spaceId", "provider"].every(
      (key) =>
        Reflect.get(metadata.config ?? {}, key) === Reflect.get(config, key)
    )
  )
    throw new Error("修改连接请重新验证网盘。");
  await options.metadata.write({ ...metadata, config });
  return config;
}

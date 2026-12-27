import { createOfficialSyncAccountClient } from "./official-account-client";
import { OfficialAutoSyncScheduler } from "./official-auto-sync";
import {
  OfficialCtrlClient,
  type LocalSyncSnapshot
} from "./official-ctrl-client";
import {
  OfficialSyncRemote,
  savedOfficialSnapshot,
  type OfficialRemoteOverlay
} from "./official-remote";
import { withAgentTeamSync } from "./agent-workspace";
import type { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import { recoverSyncWorkspace } from "./initialization-workspace";
import { createHash, randomUUID } from "node:crypto";
import { BrowserWindow, ipcMain } from "electron";
import {
  DEVICE_SYNC_IPC_CHANNEL,
  DeviceSyncRequestEnvelopeSchema,
  DeviceSyncInventorySchema,
  DeviceSyncValidationFailureDetailsSchema,
  SyncItemValidationError,
  SyncManifestHistory,
  DeviceSyncWorkspaceCommandEnvelopeSchema,
  createEnvelope,
  dispatchSyncRequest,
  isBuiltinSyncItem,
  syncErrorMessage,
  syncResponseSchema,
  type CommandEnvelope,
  type CommandResult,
  type ExternalControlResourceChange,
  type DeviceSyncWorkspaceRequest
} from "@deepwrite/contracts";
import { DeviceSyncService } from "./engine/service";
import {
  createDesktopSyncLocalStore,
  DesktopSyncCredentialStore,
  DesktopSyncMetadataStore
} from "./local-storage";
import { withModelConfigSync, type ModelSyncPort } from "./model-workspace";
import { WebDavSyncTransport } from "./webdav";
import { electronDavFetch } from "./webdav-fetch";

export function createDesktopDeviceSync(
  root: string,
  options: {
    command(command: CommandEnvelope): Promise<CommandResult>;
    workspaceDirectory(): Promise<string | null>;
    busy(): boolean;
    /** Something arrived in the background, so what the window shows is out of date. */
    changed?(change: ExternalControlResourceChange): void;
    models: ModelSyncPort;
    teams: AgentTeamConfigStore;
    marketplace?():
      import("../../main/marketplace-client").MarketplaceClient | undefined;
  }
) {
  const hash = (value: string) =>
    createHash("sha256").update(value, "utf8").digest("hex");
  const metadata = new DesktopSyncMetadataStore(root);
  const local = createDesktopSyncLocalStore(root, hash);
  const credentials = new DesktopSyncCredentialStore(root);
  let ctrlClient: OfficialCtrlClient | null = null;
  const manifests = new SyncManifestHistory(hash, 8);
  let lastSnapshot: LocalSyncSnapshot | null = null;
  const keepSnapshot = (snapshot: LocalSyncSnapshot | null) => {
    lastSnapshot = snapshot;
    if (snapshot) manifests.add(snapshot.commitJson);
  };
  let lastOverlay: OfficialRemoteOverlay = {
    channelMode: "official-staging",
    stagingExpiresAt: null,
    onlineDeviceIds: [],
    expiredPeers: [],
    quota: null,
    lastTransferSummary: null
  };
  let officialSignedIn: boolean | undefined;

  const officialAccount = createOfficialSyncAccountClient({
    root,
    marketplace: () => options.marketplace?.(),
    onlineDeviceIds: () =>
      ctrlClient?.onlinePeers().map((p) => p.deviceId) ??
      lastOverlay.onlineDeviceIds,
    peerAgentRunning: (deviceId) =>
      ctrlClient?.onlinePeers().find((p) => p.deviceId === deviceId)
        ?.agentRunning
  });

  const holder: { service?: DeviceSyncService } = {};
  /** Items written to this device by the current run. */
  const received = new Set<string>();
  const ackWaiters = new Map<number, Set<(acked: boolean) => void>>();
  const resolveAck = (sequence: number, acked: boolean) => {
    const waiters = ackWaiters.get(sequence);
    if (!waiters) return;
    ackWaiters.delete(sequence);
    for (const resolve of waiters) resolve(acked);
  };
  const waitForRelayAck = (sequence: number, timeoutMs: number) =>
    new Promise<boolean>((resolve) => {
      const done = (acked: boolean) => {
        clearTimeout(timer);
        const set = ackWaiters.get(sequence);
        set?.delete(done);
        if (set && set.size === 0) ackWaiters.delete(sequence);
        resolve(acked);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      let set = ackWaiters.get(sequence);
      if (!set) {
        set = new Set();
        ackWaiters.set(sequence, set);
      }
      set.add(done);
    });

  const autoSync = new OfficialAutoSyncScheduler({
    getContext: () => {
      return {
        enabled:
          Boolean(lastConfig?.spaceId) &&
          (lastConfig?.provider === "official"
            ? lastConfig.autoSyncOnline
            : lastWebdavAutoSync),
        firstSyncConfirmed: lastFirstSyncConfirmed,
        localAgentRunning: options.busy(),
        remoteAgentRunning: ctrlClient?.anyPeerAgentRunning() ?? false,
        hasPendingChanges: async () => {
          if (!holder.service) return false;
          let st: import("@deepwrite/contracts").SyncStatus;
          try {
            // Ask the relay for peer commits; cached status only knows the last sync.
            st = await holder.service.check();
          } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            // A manual sync is already running; let it carry the changes.
            if (msg.includes("同步正在进行")) return false;
            // Let the sync run report the real error.
            return true;
          }
          // What already waits for the user is not a reason to run again; a failure may have passed.
          const waiting = new Set(
            st.problems
              .filter(
                ({ reason }) =>
                  reason !== "failed" && reason !== "cloud-unreachable"
              )
              .map((problem) => problem.key)
          );
          return st.items.some(
            (i) =>
              i.included && (i.dirty || i.remoteDirty) && !waiting.has(i.key)
          );
        },
        runAutoSync: async (opts) => {
          if (!holder.service) return "failed";
          received.clear();
          try {
            await holder.service.syncAuto(opts);
            return "completed";
          } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (msg.includes("正在写作或生成中")) return "peer_busy";
            return "failed";
          } finally {
            // The sync page reloads after its own runs; nothing else knows that a run in the background did.
            for (const key of received) {
              const change = syncedResource(key);
              if (change) options.changed?.(change);
            }
          }
        }
      };
    }
  });
  let lastConfig: import("@deepwrite/contracts").SyncConfig | null = null;
  let lastFirstSyncConfirmed = false;
  let lastWebdavAutoSync = false;
  let attachedSpaceKey = "";

  const readAutoSync = async () => {
    lastWebdavAutoSync = (await local.state()).webdavAutoSync;
  };

  const ensureOfficialState = (
    st: import("@deepwrite/contracts").SyncStatus
  ) => {
    lastFirstSyncConfirmed = st.firstSyncConfirmed;
    const key =
      st.config?.provider === "official" && st.config.spaceId
        ? `${st.config.endpoint}|${st.config.spaceId}|${st.config.deviceId ?? ""}`
        : "";
    lastConfig = st.config;
    if (key && key !== attachedSpaceKey) {
      attachedSpaceKey = key;
      attachCtrl(st.config);
    } else if (!key && attachedSpaceKey) {
      attachedSpaceKey = "";
      attachCtrl(null);
    } else {
      autoSync.refreshState();
    }
  };

  const attachCtrl = (
    cfg: import("@deepwrite/contracts").SyncConfig | null
  ) => {
    lastConfig = cfg;
    attachedSpaceKey =
      cfg?.provider === "official" && cfg.spaceId
        ? `${cfg.endpoint}|${cfg.spaceId}|${cfg.deviceId ?? ""}`
        : "";
    ctrlClient?.stop();
    ctrlClient = null;
    if (!cfg || cfg.provider !== "official" || !cfg.spaceId) {
      autoSync.start();
      return;
    }
    const devId = cfg.deviceId;
    if (!devId) return;
    ctrlClient = new OfficialCtrlClient({
      endpoint: cfg.endpoint,
      spaceId: cfg.spaceId,
      deviceId: devId,
      getToken: () => credentials.get("official"),
      refreshToken: async () => {
        const res = await officialAccount.refreshToken();
        await credentials.set(res.syncToken, "official");
        return res.syncToken;
      },
      isBusy: () => options.busy(),
      getSnapshot: () => lastSnapshot,
      manifests,
      onOnlinePeersChanged: (peers) => {
        lastOverlay = {
          ...lastOverlay,
          onlineDeviceIds: peers.map((p) => p.deviceId),
          channelMode: peers.length > 0 ? "official-relay" : "official-staging"
        };
        autoSync.refreshState();
      },
      onPeerAgentIdle: () => {
        autoSync.notifyRemoteAgentIdle();
      },
      onSyncNotify: (frame) => {
        if (frame.no_push_back) return;
        if (
          frame.has_changes &&
          lastConfig?.provider === "official" &&
          lastConfig.autoSyncOnline
        ) {
          // Ack only a pull that really happened, so the sender keeps staging otherwise.
          void autoSync
            .triggerCheck({ noPushBack: true, force: true })
            .then((pulled) => {
              if (pulled) {
                ctrlClient?.sendPullAck(frame.origin_device_id, frame.sequence);
              }
            });
        }
      },
      onPullAck: (frame) => {
        resolveAck(frame.sequence, true);
      }
    });
    ctrlClient.start();
    autoSync.start();
  };
  const request = async (
    payload: DeviceSyncWorkspaceRequest
  ): Promise<unknown> => {
    if (holder.service?.closed) throw new Error("同步已停止。");
    const id = `sync_${randomUUID()}`;
    const command = DeviceSyncWorkspaceCommandEnvelopeSchema.parse(
      createEnvelope("deviceSync.workspace", payload, { id, correlationId: id })
    );
    const result = await options.command(command);
    if (result.status !== "accepted") {
      const validation = DeviceSyncValidationFailureDetailsSchema.safeParse(
        result.error.details
      );
      if (
        result.error.code === "device_sync.validation_failed" &&
        validation.success
      )
        throw new SyncItemValidationError(
          validation.data.paths,
          result.error.message
        );
      throw new Error(result.error.message);
    }
    return result.payload;
  };
  const workspace = withAgentTeamSync(
    withModelConfigSync(
      {
        list: async () => {
          const workspaceDirectory = await options.workspaceDirectory();
          const inventory = DeviceSyncInventorySchema.parse(
            await request({
              operation: "list",
              workspaceDirectory: workspaceDirectory ?? undefined
            })
          );
          if (!workspaceDirectory)
            inventory.issues.push({
              key: "dw-preset:*",
              title: "DW 预设",
              message: "请先选择本机工作目录。"
            });
          return inventory;
        },
        validate: async (item) => {
          await request({ operation: "validate", item });
        },
        supportsItem: (item) => !isBuiltinSyncItem(item),
        recover: async () => {
          await recoverSyncWorkspace(root, metadata, request);
        },
        apply: async (key, expected, next, applyOptions) => {
          if (options.busy())
            throw new Error("作品正在生成或保存，请完成后再同步。");
          const workspaceDirectory = await options.workspaceDirectory();
          if (!workspaceDirectory) throw new Error("请先选择本机工作目录。");
          await request({
            operation: "apply",
            key,
            expected,
            next,
            workspaceDirectory,
            ...(applyOptions?.replaceUnreadable
              ? { replaceUnreadable: true }
              : {})
          });
        }
      },
      options.models
    ),
    options.teams,
    options.busy
  );
  const service = new DeviceSyncService({
    runtime: {
      id: randomUUID,
      now: () => new Date().toISOString(),
      hash
    },
    metadata,
    local,
    credentials,
    officialAccount,
    isBusy: () => options.busy(),
    getLiveOverlay: () => ({
      ...(lastConfig?.provider === "official"
        ? lastOverlay
        : { channelMode: "webdav" as const }),
      autoSync: autoSync.status(),
      ...(officialSignedIn !== undefined ? { officialSignedIn } : {})
    }),
    onConfigChanged: (next) => {
      void readAutoSync().then(() => {
        if (!holder.service?.closed) attachCtrl(next);
      });
    },
    remote: (config, credential, signal, extra) => {
      if (config.provider !== "official" || !config.spaceId) {
        throw new Error("请先登录官方小站账号后再开启官方同步。");
      }
      return new OfficialSyncRemote({
        endpoint: config.endpoint,
        spaceId: config.spaceId,
        deviceId: config.deviceId ?? "",
        token: credential,
        runtime: {
          id: randomUUID,
          now: () => new Date().toISOString(),
          hash
        },
        signal,
        forceFullSnapshot: extra?.forceFullSnapshot,
        autoSync: extra?.autoSync,
        noPushBack: extra?.noPushBack,
        onSyncPublished: (info) => {
          ctrlClient?.sendSyncNotify(info);
        },
        waitForRelayAck,
        refreshToken: async () => {
          const res = await officialAccount.refreshToken();
          await credentials.set(res.syncToken, "official");
          return res.syncToken;
        },
        onTokenRefreshed: (tok) => {
          void credentials.set(tok, "official");
        },
        onOverlay: (ov) => {
          lastOverlay = ov;
        },
        onSnapshotUpdated: keepSnapshot,
        loadOwnCommit: async () => (await metadata.read())?.published ?? null
      });
    },
    transport: (config, password, options) =>
      new WebDavSyncTransport(config, password, electronDavFetch, options),
    workspace: {
      ...workspace,
      apply: async (key, expected, next, applyOptions) => {
        await workspace.apply(key, expected, next, applyOptions);
        received.add(key);
      }
    }
  });
  holder.service = service;
  // Connect the control channel at launch, not only once the sync page asks for status.
  void Promise.all([metadata.read(), readAutoSync()])
    .then(([saved]) => {
      if (!saved || service.closed || attachedSpaceKey) return;
      lastFirstSyncConfirmed = saved.firstSyncConfirmed;
      if (!lastSnapshot) keepSnapshot(savedOfficialSnapshot(saved, hash));
      attachCtrl(saved.config);
    })
    .catch(() => undefined);
  const baseStatus = service.status.bind(service);
  service.status = async (statusOptions) => {
    const st = await baseStatus(statusOptions);
    if (!statusOptions?.cached) await readAutoSync();
    ensureOfficialState(st);
    return {
      ...st,
      ...(lastConfig?.provider === "official"
        ? lastOverlay
        : { channelMode: "webdav" as const }),
      autoSync: autoSync.status(),
      ...(officialSignedIn !== undefined ? { officialSignedIn } : {})
    };
  };
  const baseOverview = service.officialOverview.bind(service);
  service.officialOverview = async () => {
    const ov = await baseOverview();
    officialSignedIn = ov.signedIn;
    return ov;
  };
  const baseClose = service.close.bind(service);
  service.close = async () => {
    for (const sequence of [...ackWaiters.keys()]) resolveAck(sequence, false);
    autoSync.dispose();
    ctrlClient?.stop();
    ctrlClient = null;
    await baseClose();
  };
  return Object.assign(service, {
    notifyAgentRunning(running: boolean) {
      ctrlClient?.notifyAgentRunning(running);
      if (running) return;
      autoSync.notifyLocalAgentIdle();
      autoSync.notifyLocalChange();
    },
    /** Something was saved on this device. */
    notifyLocalChange() {
      autoSync.notifyLocalChange();
    },
    /** Sends what automatic sync has not sent yet; call while Core still answers. */
    async flush() {
      if (service.closed) return;
      await autoSync.flush();
    }
  });
}
/** What the window has to reload for an item that changed on disk. */
function syncedResource(key: string): ExternalControlResourceChange | null {
  const separator = key.indexOf(":");
  const kind = key.slice(0, separator);
  const resourceId = key.slice(separator + 1);
  if (kind === "book" || kind === "long-book")
    return { domain: "work", resourceId };
  if (/^(?:skill|material)-/u.test(kind))
    return { domain: "library", resourceId };
  if (kind === "dw-preset") return { domain: "preset", resourceId };
  if (kind === "agent-team" || kind === "team-binding")
    return { domain: "agent_team", resourceId };
  return null;
}

export function registerDeviceSyncIpc(
  service: () => DeviceSyncService | undefined,
  window: (
    event: Electron.IpcMainInvokeEvent
  ) => BrowserWindow | null | undefined,
  busy: () => boolean
): void {
  ipcMain.handle(DEVICE_SYNC_IPC_CHANNEL, async (event, raw: unknown) => {
    try {
      const main = window(event);
      if (!main || main.isDestroyed() || event.sender !== main.webContents)
        throw new Error("无效的同步请求来源。");
      const parsed = DeviceSyncRequestEnvelopeSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ok: false,
          message: "请填写有效的 HTTPS 地址、账号和同步目录。"
        };
      }
      const input = parsed.data;
      const api = service();
      if (!api) throw new Error("同步尚未初始化。");
      if (["run", "restore"].includes(input.payload.operation) && busy())
        throw new Error("作品正在生成或保存，请完成后再同步。");
      return {
        ok: true,
        value: syncResponseSchema.parse(
          await dispatchSyncRequest(api, input.payload)
        )
      };
    } catch (error) {
      return { ok: false, message: syncErrorMessage(error) };
    }
  });
}

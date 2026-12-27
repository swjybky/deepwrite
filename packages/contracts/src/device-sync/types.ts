import type { SyncDisplayText } from "./display-text";
import type { SyncCommand } from "./commands";
import type { SyncLocalStore, SyncVersion } from "./local-state";
import type { SyncProblem } from "./problems";
import type {
  SyncClock,
  SyncCommit,
  SyncConfig,
  SyncFileRef,
  SyncItem,
  SyncMetadata,
  SyncRevision,
  SyncSpace,
  WebdavSyncConfig
} from "./schemas";

type SyncPhase =
  | "idle"
  | "saving"
  | "checking"
  | "transferring"
  | "applying"
  | "complete"
  | "partial"
  | "cancelled"
  | "failed";
export interface SyncProgress {
  phase: SyncPhase;
  completed: number;
  total: number;
  title: string;
  titleText?: SyncDisplayText | undefined;
  filesCompleted?: number | undefined;
  filesTotal?: number | undefined;
}
export interface SyncIssue {
  key: string;
  title: string;
  token: string;
  reason:
    "conflict" | "delete" | "unsupported" | "busy" | "failed" | "first-sync";
  message: string;
  messageText?: SyncDisplayText | undefined;
  titleText?: SyncDisplayText | undefined;
  /** Why the cloud copy cannot be read. Only a damaged one may be replaced with the local copy. */
  remoteFault?: "damaged" | "format" | undefined;
  paths: string[];
  local: SyncItem | null;
  base?: SyncItem | null | undefined;
  versions: { deviceName: string; item: SyncItem | null; clock: SyncClock }[];
}
interface SyncDevice {
  id: string;
  name: string;
  updatedAt: string;
  receivedCurrent: boolean;
}
export type SyncCredentialProvider = "webdav" | "official";
export interface OfficialSyncQuota {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  stagingTtlHours: number;
  maxObjectBytes: number;
  maxDevices: number;
}
export interface OfficialSyncExpiredPeer {
  deviceId: string;
  deviceName: string;
  expiredAt: string;
}
export interface OfficialSyncAutoStatus {
  enabled: boolean;
  intervalMinutes: 30;
  state: "idle" | "scheduled" | "waiting_agent_idle" | "running" | "disabled";
  waitingAgentSide?: "local" | "remote" | null | undefined;
  nextRunAt: string | null;
  lastAutoSyncAt: string | null;
  lastSkipReason?:
    | "busy"
    | "no-changes"
    | "first-sync-unconfirmed"
    | "failed"
    | null
    | undefined;
}
export interface OfficialSyncTransferSummary {
  mode: "delta" | "full_snapshot" | "relay-delta";
  changedFiles: number;
  skippedFiles: number;
  transferredBytes: number;
}
export interface OfficialSyncOverviewDevice {
  deviceId: string;
  deviceName: string;
  platform: "desktop" | "ios" | "android" | "web";
  thisDevice: boolean;
  online: boolean;
  agentRunning?: boolean | undefined;
  createdAt: string;
  updatedAt: string;
}
export interface OfficialSyncOverview {
  available: boolean;
  signedIn: boolean;
  accountName: string | null;
  relayUrl: string;
  spaceId: string;
  devices: OfficialSyncOverviewDevice[];
  limits: {
    maxDevices: number;
    stagingTtlHours: number;
    userQuotaBytes: number;
    maxObjectBytes: number;
    autoSyncIntervalMinutes: number;
  };
}
export interface OfficialSyncRegistration {
  relayUrl: string;
  spaceId: string;
  deviceId: string;
  syncToken: string;
  expiresAt: string;
  limits: OfficialSyncOverview["limits"];
}
export interface OfficialSyncAccountPort {
  overview(): Promise<OfficialSyncOverview>;
  register(input: {
    deviceId?: string | undefined;
    deviceName: string;
    platform: "desktop" | "ios" | "android" | "web";
  }): Promise<OfficialSyncRegistration>;
  refreshToken(): Promise<{
    relayUrl: string;
    spaceId: string;
    deviceId: string;
    syncToken: string;
    expiresAt: string;
  }>;
  revokeDevice(deviceId: string): Promise<void>;
}
export interface SyncStatus {
  config: SyncConfig | null;
  credentialSaved: boolean;
  deviceId: string;
  progress: SyncProgress;
  lastSuccessAt: string | null;
  lastCheckedAt: string | null;
  firstSyncConfirmed: boolean;
  items: {
    key: string;
    title: string;
    kind: SyncItem["kind"];
    included: boolean;
    dirty: boolean;
    remoteDirty: boolean;
    /** The device whose change waits here, and when it published it. */
    remoteDevice: string | null;
    remoteAt: string | null;
  }[];
  issues: SyncIssue[];
  problems: SyncProblem[];
  /** Spaces this device used before and can continue. */
  otherSpaces: {
    id: string;
    provider: SyncConfig["provider"];
    directory: string | null;
    lastSuccessAt: string | null;
  }[];
  devices: SyncDevice[];
  /** Replaced versions that can be restored, newest first. */
  history: SyncVersion[];
  channelMode?: "webdav" | "official-relay" | "official-staging" | undefined;
  stagingExpiresAt?: string | null | undefined;
  onlineDeviceIds?: string[] | undefined;
  expiredPeers?: OfficialSyncExpiredPeer[] | undefined;
  quota?: OfficialSyncQuota | null | undefined;
  autoSync?: OfficialSyncAutoStatus | null | undefined;
  lastTransferSummary?: OfficialSyncTransferSummary | null | undefined;
  officialSignedIn?: boolean | undefined;
}
export interface SyncRemotePort {
  setFileProgress(listener: (completed: number, total: number) => void): void;
  reuseItems(items: (SyncItem | null)[]): Promise<void>;
  spaces(): Promise<SyncSpace[]>;
  createSpace(name: string): Promise<SyncSpace>;
  devices(
    spaceId: string,
    known?: LoadedSyncDevice[]
  ): Promise<LoadedSyncDevice[]>;
  /** Devices the last `devices` call had to leave out or serve from an older record. */
  unreadableDevices?(): { id: string; name: string }[];
  readContent(spaceId: string, ref: SyncFileRef): Promise<string>;
  /** Whether the cloud still holds every file of these revisions. */
  intact?(spaceId: string, revisions: SyncRevision[]): Promise<boolean>;
  /** Fetches the files of these revisions together, so that `item` finds them at hand. */
  prefetch?(spaceId: string, revisions: SyncRevision[]): Promise<void>;
  item(spaceId: string, revision: SyncRevision): Promise<SyncItem | null>;
  revision(
    spaceId: string,
    item: SyncItem | null,
    identity: Pick<SyncItem, "kind" | "id" | "title">,
    clock: SyncClock,
    previous: SyncRevision[]
  ): Promise<SyncRevision>;
  uploadContents(
    spaceId: string,
    contents: Iterable<string>,
    known?: ReadonlyMap<string, SyncFileRef>
  ): Promise<Map<string, SyncFileRef>>;
  publish(commit: SyncCommit, previous?: SyncCommit): Promise<string>;
  /** Whether a run may publish what it has so far, so that being cut off costs little. */
  readonly publishesPartially?: boolean;
  shouldForcePublish?(): boolean;
  /** Keeps local file contents at hand for remotes that publish without a remote pack store. */
  retainContents?(items: Iterable<SyncItem | null>): Promise<void>;
  /** Called when the previous commit is reused instead of publishing an identical one. */
  adoptPublished?(commit: SyncCommit): void;
}
export interface SyncTransportOptions {
  /** Wait out rate limits and dropped connections; for runs that lose work when they stop. */
  patient?: boolean | undefined;
}
export interface SyncTransport {
  get(path: string, signal?: AbortSignal): Promise<string | null>;
  put(path: string, content: string, signal?: AbortSignal): Promise<void>;
  list(path: string, signal?: AbortSignal): Promise<string[]>;
  mkdir(path: string, signal?: AbortSignal): Promise<void>;
  remove(path: string, signal?: AbortSignal): Promise<void>;
  test(signal?: AbortSignal): Promise<void>;
}
export interface SyncWorkspacePort {
  list(): Promise<{
    items: SyncItem[];
    /** Local-only teams still share the catalog's unique name constraint. */
    reservedTeamNames?: string[];
    issues: {
      key: string;
      title: string;
      message: string;
      messageText?: SyncDisplayText | undefined;
    }[];
  }>;
  /**
   * The implementation must compare expected while holding its project write queue. `replaceUnreadable` installs
   * next in place of a local copy that cannot be read, which stays on disk.
   */
  apply(
    key: string,
    expected: SyncItem | null,
    next: SyncItem | null,
    options?: { replaceUnreadable?: boolean }
  ): Promise<void>;
  validate(item: SyncItem): Promise<void>;
  supportsItem?(item: Pick<SyncItem, "kind" | "id">): boolean;
  recover(): Promise<void>;
}
export interface SyncMetadataStore {
  /** Returns validated metadata; callers share it and must not change it. */
  read(): Promise<SyncMetadata | null>;
  write(value: SyncMetadata): Promise<void>;
}
export interface SyncCredentialStore {
  get(provider?: SyncCredentialProvider): Promise<string | null>;
  set(value: string, provider?: SyncCredentialProvider): Promise<void>;
  delete(provider?: SyncCredentialProvider): Promise<void>;
}
export interface SyncRuntime {
  hash(value: string): string;
  id(): string;
  now(): string;
}
export interface SyncServiceOptions {
  metadata: SyncMetadataStore;
  local: SyncLocalStore;
  credentials: SyncCredentialStore;
  workspace: SyncWorkspacePort;
  runtime: SyncRuntime;
  transport(
    config: WebdavSyncConfig,
    password: string,
    options?: SyncTransportOptions
  ): SyncTransport;
  remote?(
    config: SyncConfig,
    credential: string,
    signal?: AbortSignal,
    options?: {
      forceFullSnapshot?: boolean | undefined;
      autoSync?: boolean | undefined;
      noPushBack?: boolean | undefined;
    }
  ): SyncRemotePort;
  officialAccount?: OfficialSyncAccountPort;
  isBusy?(): boolean;
  getLiveOverlay?(): Partial<SyncStatus>;
  onConfigChanged?(config: SyncConfig | null): void;
  onSyncPublished?(info: {
    spaceId: string;
    deviceId: string;
    sequence: number;
    hasChanges: boolean;
    trigger: "manual" | "auto";
  }): void;
}
export interface SyncApi {
  status(options?: { cached?: boolean }): Promise<SyncStatus>;
  check(): Promise<SyncStatus>;
  connect(config: SyncConfig, password: string): Promise<SyncSpace[]>;
  join(spaceId: string | null, name?: string): Promise<SyncStatus>;
  configure(config: SyncConfig): Promise<SyncStatus>;
  joinCode(): Promise<string>;
  officialOverview(): Promise<OfficialSyncOverview>;
  officialEnable(input: {
    deviceName: string;
    autoSyncOnline?: boolean | undefined;
  }): Promise<SyncStatus>;
  officialRevokeDevice(deviceId: string): Promise<OfficialSyncOverview>;
  run(command: SyncCommand): Promise<SyncStatus>;
  switchSpace(id: string): Promise<SyncStatus>;
  setAutoSync(enabled: boolean): Promise<SyncStatus>;
  cancel(): void;
  restore(historyId: string): Promise<SyncStatus>;
}
export interface LoadedSyncDevice {
  hash: string;
  commit: SyncCommit;
}

export default {
  pendingSync: "Pending sync",
  syncScope: "Sync scope",
  devices: "Devices",
  historyRecovery: "History and recovery",
  initializeFromRemote: "Initialize from remote",
  connectionSettings: "Connection settings",
  connectionCodeFailed:
    "Could not generate the connection code. Please configure your phone manually.",
  deviceSync: "Device sync",
  syncEyebrow: "Your cloud storage · Continuous writing",
  syncDescription: "Write on your computer and continue on your phone.",
  connectPhone: "Connect phone",
  backToSync: "Back to sync overview",
  readSyncStatus: "Read sync status",
  loadingSyncStatus: "Loading sync status…",
  statusNotLoaded: "Sync status has not loaded.",
  reload: "Reload",
  syncPages: "Sync pages",
  localWorksUnavailable: "Unable to sync local works?",
  initializeHelp:
    "If your phone has a complete copy, download and verify it to reinitialize this device.",
  connectedDevices: "Connected devices",
  deviceStatusAsOf:
    "From the last sync check; this does not indicate whether devices are online. Last checked: {date}",
  notChecked: "Not checked yet",
  thisDevice: " (this device)",
  latestRetrieved: "Latest local changes retrieved",
  retrievalUnconfirmed: "Retrieval of the latest local changes is unconfirmed",
  restoreDescription:
    "Restoring updates only this device. The changes upload on your next manual sync. The current version is retained.",
  restoreVersion: "Restore this version",
  scanConnectionCode: "Scan the code with your phone",
  scanInstructions:
    "On your phone, open Device sync → Scan computer connection code. Verify the account and enter your cloud storage app password to join.",
  codeContainsNoPassword:
    "The QR code contains connection settings, but no password.",
  hideConnectionCode: "Hide connection code",
  connectionQrCode: "QR code for connecting mobile sync",
  restoreLocally: "Restore to this device",
  restoreConfirmation:
    "Restore a previous version of “{title}”. The current version will be retained.",
  restore: "Restore",
  useRemoteItem: "{title}: use remote",
  useAllRemote: "Use remote for all",
  useRemote: "Use remote",
  useLocalItem: "{title}: use local",
  useAllLocal: "Use local for all",
  useLocal: "Use local",
  localChangesPending: "Local changes · Awaiting upload",
  remoteChangesPending: "Remote updates · Awaiting download",
  bothChangedChoose: "Both versions changed · Choose a version",
  firstSyncPreview: "First sync preview",
  firstSyncDescription:
    "Align local and remote contents for the first time. Later previews show only pending uploads and downloads.",
  firstSyncConfirmationHelp:
    "Transfer begins only after you select “Confirm and start first sync” above. Works are matched by identity, and conflicts are confirmed separately.",
  collapseFullList: "Collapse full list",
  viewAllItems: "View {count} item | View all {count} items",
  noPendingChanges: "No changes to sync. View synced contents in Sync scope.",
  affectedFiles: "Affected files: {files}",
  replaceCloudCopy: "Replace cloud copy with this device's",
  replaceCloudConfirm:
    "Replace the cloud copy of “{title}” with this device's version? Other devices will receive it.",
  skipOnThisDevice: "Skip on this device",
  repairFromSourceHelp:
    "On the computer that has the original, open History & recovery and choose Check and repair cloud.",
  checkAndRepair: "Check and repair cloud",
  remoteDeletionHelp:
    "This item was deleted remotely. Using remote will also delete it here; using local will keep and upload it.",
  myComputer: "My computer",
  chooseSyncSpace: "Choose a sync space",
  joinSpaceDescription:
    "Join a space used by another device. A content preview appears before the first sync.",
  spaceSummary: "{count} items · Last updated {date}",
  createWritingSpace: "Create a writing space",
  backToConnection: "Back to connection settings",
  connectCloudStorage: "Connect your cloud storage",
  manualSyncDescription:
    "Your computer and phone share one space. You start each sync manually.",
  cloudProvider: "Cloud storage provider",
  nutstore: "Nutstore",
  otherWebdav: "Other WebDAV",
  serverAddress: "Server address",
  webdavAddress: "WebDAV server address",
  account: "Account",
  storageAccount: "Cloud storage account",
  appPassword: "App password",
  storageAppPassword: "Cloud storage app password",
  keepSavedPassword: "Leave blank to use the saved password",
  enterAppPassword: "Enter your cloud storage app password",
  getNutstorePassword: "How to get a Nutstore app password",
  advancedSettings: "Advanced settings",
  syncDirectory: "Sync directory",
  deviceName: "Device name",
  verifyingConnection: "Verifying connection…",
  connectContinue: "Connect and continue",
  syncContents: "Sync contents",
  scopeDescription:
    "Choose categories or individual items. Turning an item off pauses sync on this device and keeps existing data. Include any skill and material libraries linked to your works.",
  dwPresets: "DW presets",
  agentTeams: "Agent teams",
  agentTeamNote:
    "Sync short fiction, script and long fiction teams. Members keep saved preset copies. Choose library presets separately.",
  teamDefaults: "Default teams",
  defaultShort: "Short fiction default",
  defaultScript: "Script default",
  defaultLong: "Long fiction default",
  teamBindingTitle: "Teams linked to {title}",
  teamBindings: "Teams linked to works",
  teamBindingNote:
    "Include the work and its teams. Sync preserves their order. Works without links use the default team for their type.",
  modelConfig: "Model settings",
  modelConfigNote:
    "Custom models sync with their name, endpoint, parameters, and API key. The key is stored with the model in your own cloud drive, kept encrypted on this device, and shown masked. DeepWrite-managed models are not synced.",
  selectAll: "Select all",
  selectAllGroup: "Select all in {category}",
  expandGroup: "Expand {category}",
  collapseGroup: "Collapse {category}",
  enabledCount: "{enabled} / {total} items enabled",
  syncPaused: "Sync paused",
  bothChanged: "Changed on both devices",
  awaitingUpload: "Awaiting upload",
  awaitingDownload: "Awaiting download",
  synced: "Synced",
  syncItem: "Sync {title}",
  noSyncableContent: "No {category} content available to sync",
  initializeDevice: "Initialize this device from remote data",
  initializeDescription:
    "Use this when works open on your phone but local folders are missing, their structure is incompatible, or a normal download cannot finish.",
  initializeSteps:
    "Upload all works and reference libraries from your phone or another computer, then select that device. You will confirm replacement after the download is verified.",
  initializeConsequences:
    "All local work and reference lists, including paused and local-only items, and sync history will be replaced. Old work folders and recovery information are retained, along with cloud connections and keys. Custom models are added or updated from the remote settings; other local models are not deleted. Presets, teams and links stay on this device. Use regular sync afterwards to get settings from the other device.",
  sourceDevice: "Source device",
  initializationSource: "Initialization source device",
  noOtherDevices: "No other devices found",
  lastUpload: "Last uploaded: {date}",
  noRemoteUploads:
    "No uploads from other devices found. Upload from your phone first, then select “Check remote updates”.",
  checkRemoteUpdates: "Check remote updates",
  downloadPreviewAgain: "Download preview again",
  downloadPreview: "Download and preview remote data",
  initializationFailedTitle: "Initialization incomplete",
  ignoreOtherDevicesPreview: "Ignore other devices and preview",
  ignoredDevicesSummary:
    "Ignored unmerged records from ({devices}); using “{device}” only.",
  skippedUnsupportedSummary:
    "Skipped {count} unsupported item(s); remote originals remain intact.",
  remoteVerified: "Remote data verified",
  sourceSummary: "Source: {device} · {date}",
  replacementSummary:
    "Replace {local} local works and reference items with {remote} remote items and {files} files.",
  uploadedVersionOnly:
    "Only this device's uploaded version is used; chat history is not imported. Preview again if local or remote contents change.",
  initializeWithVersion: "Initialize with this version",
  replaceLocalContents: "Replace local works and reference libraries?",
  replaceConfirmation:
    "Replace all local work and reference lists with {count} items uploaded by “{device}”. Local-only content and changes that have not uploaded will not be merged.",
  recoveryPreserved:
    "Old work folders and recovery information are retained. Reopen the original folders to recover them. Remote data will not be deleted.",
  confirmInitialize: "Confirm replacement and initialize",
  syncStatus: "Sync status",
  uploadSummary: "{count} pending upload | {count} pending uploads",
  downloadSummary: "{count} pending download | {count} pending downloads",
  bothChangedSummary:
    "{count} item changed on both | {count} items changed on both",
  confirmFirstSync: "Confirm and start first sync",
  previewFirstSync: "Preview first sync",
  uploadLocalChanges: "Upload local changes",
  downloadRemoteUpdates: "Download remote updates",
  resolveIncompleteHelp:
    "Use the selected side's complete version to resolve unfinished items. Previous local versions remain available in History and recovery.",
  syncRecords: "Sync records and device acknowledgments",
  lastSuccess: "Last successful operation: {date}",
  noFullSuccess:
    "No fully successful operation yet. Unfinished items can be resolved individually.",
  firstSyncIncomplete: "First sync not completed",
  uploadedChangesVisibility:
    "{status}. Only uploaded data is checked; edits not uploaded by the other device are not visible.",
  remoteCheckedAt: "Remote checked: {date}",
  remoteNotChecked: "Remote not checked yet",
  firstSyncAlignment: "First sync: align selected contents",
  latestStatusUnknown:
    "The operation did not finish. The latest status is not confirmed.",
  incompleteItems: "{count} item not synced | {count} items not synced",
  conflictingItems:
    "{count} item changed on both devices | {count} items changed on both devices",
  pendingUploadCount:
    "{count} local change awaiting upload | {count} local changes awaiting upload",
  pendingDownloadCount:
    "{count} remote update awaiting download | {count} remote updates awaiting download",
  localCleanRemoteUnchecked:
    "No local changes to upload; remote not checked yet",
  devicesSynced: "Local and remote contents are synced",
  noOtherSyncRecords: "No sync records from another device found",
  devicesNotAcknowledged:
    "{devices} have not confirmed retrieval of the latest local changes",
  otherDeviceAcknowledged:
    "The other device confirmed retrieval of the latest local changes",
  preparingBadge: "Preparing",
  preparingLocalContents: "Preparing local contents",
  checkingBadge: "Checking",
  checkingRemote: "Checking remote updates",
  writingBadge: "Writing",
  writingLocalContents: "Writing local contents",
  uploadingBadge: "Uploading",
  uploadingLocal: "Uploading local changes",
  downloadingBadge: "Downloading",
  downloadingRemote: "Downloading remote updates",
  readingBadge: "Reading",
  readingChanges: "Reading changed contents",
  processingBadge: "Processing",
  processingSync: "Processing sync operation",
  confirmationPending: "Awaiting confirmation",
  confirmFirstContents: "Confirm the first sync contents",
  incomplete: "Incomplete",
  operationIncomplete: "This operation did not finish",
  cancelled: "Cancelled",
  operationCancelled: "This operation was cancelled",
  actionPending: "Pending",
  operationEnded: "This operation has ended",
  completed: "Complete",
  operationComplete: "This operation is complete",
  initializationPending: "Awaiting initialization",
  previewFirstRequired: "Preview the first sync before continuing",
  waitingManualSync: "Waiting for manual sync",
  checkPending: "Awaiting check",
  waitingRemoteCheck: "Waiting to check remote updates",
  aligned: "Aligned",
  matchesCheckedRemote: "Local contents match the last checked remote version",
  itemProgress: "{completed} / {total} items",
  pleaseWait: "Please wait",
  processingItem: "Processing: {title}",
  workFileProgress: "Current work files: {completed} / {total}",
  uploadedRecordsOnly: "Only checks change records uploaded by other devices",
  resultsAfterCompletion:
    "Sync results will appear when the operation finishes",
  chooseSyncDirection:
    "Choose to upload local changes or download remote updates",
  desktopSyncRequired: "Open this in a desktop app that supports device sync.",
  validConnectionRequired:
    "Enter a valid HTTPS address, account, and sync directory.",
  saveBeforeSync: "Save your text and resolve any save conflicts first.",
  restoredLocally:
    "Restored to this device. It will upload on your next manual sync.",
  syncIncompleteRetry: "Sync did not finish. Please try again.",
  readStatusFailed: "Could not read sync status.",
  scopeSaveFailed:
    "The sync scope could not be saved and was restored to the previous setting. {reason}",
  officialSync: "Official Sync (Free)",
  officialSyncBadge: "Official Sync · Free",
  officialSyncSub: "Zero setup · Live relay / 3-day staging",
  officialAccountReady:
    "Signed in to your official site account. No server URL or password required.",
  officialSignInRequired:
    "Sign in under Settings → Official Site before enabling Official Sync.",
  officialEnableAction: "Enable Official Sync",
  officialSaveAction: "Save Official Sync settings",
  officialEnabling: "Enabling Official Sync…",
  officialRelayLabel: "Live relay · Zero disk",
  officialStagingLabel: "3-day staging",
  officialExpiredLabel: "Staging expired",
  officialRelayDesc:
    "{count} peer device online. Data streams through memory without writing to cloud disk.",
  officialStagingDesc:
    "Offline changes go to a 72-hour delta staging slot and are automatically deleted after expiry.",
  officialStagingQuota: "3-day staging storage: {used} / {limit} MB",
  officialAutoSyncTitle:
    "Auto-sync when both online (every 30 min · incremental)",
  officialAutoSyncHint:
    "Only transfers changes when two devices are online together, never writes to 3-day staging, and waits for running agents to finish.",
  officialAutoSyncRunning:
    "Active · Both devices online and idle; changes sync incrementally.",
  officialAutoSyncWaitingAgent:
    "Waiting for agents to finish · Auto-sync is queued and resumes automatically.",
  officialAutoSyncWaitingPeer:
    "Waiting · Peer offline, skipped (never writes to 3-day staging automatically).",
  officialAutoSyncPausedConflict:
    "Paused · Unresolved conflicts present (will not overwrite text).",
  officialAutoSyncDisabled: "Off · Manual sync only.",
  officialAutoSyncFailed:
    "Last auto-sync failed · Retrying next cycle; sync manually to see why.",
  officialExpiredTitle: "3-day cloud staging was automatically cleared",
  officialExpiredDesc:
    "Temporary staging for {names} expired and was removed. Local works are untouched; future edits between existing devices stay strictly incremental.",
  officialForceRepublish: "Re-upload full local snapshot",
  officialTransferSummary:
    "Incremental: transferred {changed} changed files, skipped {skipped} unchanged ({kb} KB)",
  officialSpecRelay: "Live relay · 0 bytes on disk",
  officialSpecStaging: "72h / 200 MB auto cleanup",
  officialSpecDevices: "Up to 5 devices per account",
  officialOnline: "Online",
  officialOffline: "Offline",
  officialDeviceCount: "{count} / {max} devices bound",
  officialUnbind: "Unbind",
  officialUnbindTitle: "Unbind this device?",
  officialUnbindConfirm:
    "“{name}” will lose official sync access immediately. Local works on that device are kept.",
  officialQuotaTitle: "3-day temporary staging storage"
};

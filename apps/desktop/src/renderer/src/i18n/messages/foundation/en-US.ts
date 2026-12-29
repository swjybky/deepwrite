export default {
  versionControl: "Version control",
  versionHistory: "Save conversation edits",
  versionHistoryDescription:
    "Keep a version of each file edited per turn. View and restore in the editor. Versions stay on this device.",

  historicalContinuityReadOnly:
    "Earlier continuity records are read-only. Only the latest recorded chapter is editable.",
  permissions: "Permissions",
  approvalLabel: "Default agent approval mode",
  requestApproval: "Ask for approval",
  requestApprovalDescription:
    "Review and approve changes before the agent edits or writes your manuscript.",
  autoApproval: "Approve automatically",
  autoApprovalDescription:
    "Automatically approve agent edits and save them sequentially in the background. Automatic approval can make mistakes.",
  general: "General",
  autoSave: "Auto-save",
  autoSaveDescription:
    "Save your manuscript locally after you stop typing for a moment",
  layout: "Page layout",
  layoutDescription:
    "Choose the order of the agent and text panels in your writing workspace",
  layoutLabel: "Choose workspace layout",
  layoutSwitchAction: "Switch page layout to: {next}",
  agentFirst: "Contents · Agent · Text",
  editorFirst: "Contents · Text · Agent",
  language: "Language",
  languageDescription:
    "Choose the interface language. Manuscripts and custom content stay unchanged.",
  languageLabel: "Choose application language",
  systemLanguage: "Follow system",
  simplifiedChinese: "简体中文",
  english: "English",
  menuBar: "Show in menu bar",
  menuBarDescription:
    "Keep the app icon in the menu bar after closing the main window",
  externalControl: "Allow external agents to operate DeepWrite",
  externalControlDescription:
    "When on, local agents such as Claude and Codex can connect to DeepWrite through MCP and operate it.",
  taskNotification: "Task completion notifications",
  taskNotificationSaveFailed:
    "Could not save notification settings. Please try again.",
  taskNotificationSaveFailedDetail:
    "Could not save notification settings. Please try again: {message}",
  taskNotificationBlocked:
    "The system hasn't allowed DeepWrite to send notifications. Turn them on in your system settings to get an alert when a task finishes.",
  taskNotificationDescription:
    "Send a system notification when an agent task or book decomposition finishes. Stays quiet while the main window is in the foreground.",
  taskNotificationOpenSettings: "Open System Settings",
  taskNotificationOpenSettingsFailed:
    "Couldn't open System Settings. Open your system's notification settings manually.",
  network: "Network settings",
  proxy: "Network proxy",
  proxyDescription:
    "Connect directly to model services and cloud agents by default. Enable this to use your system or environment proxy settings. Cloud agents support HTTP, HTTPS and SOCKS proxies.",
  saveFailedDetail:
    "General settings are active for this session, but could not be saved locally: {message}",
  moreFeaturesSaveFailed:
    "More features settings could not be saved. The last saved visibility and order have been restored.",
  moreFeaturesSaveFailedDetail:
    "More features settings could not be saved. The last saved visibility and order have been restored: {message}",
  editorToolbarSaveFailed:
    "Editor toolbar settings could not be saved. The last saved settings have been restored.",
  editorToolbarSaveFailedDetail:
    "Editor toolbar settings could not be saved. The last saved settings have been restored: {message}",
  saveFailed:
    "General settings are active for this session, but could not be saved locally.",
  loadFailed: "Could not load general settings. Using defaults.",
  autoSaveFailed:
    "Auto-save is active, but its preference could not be saved locally.",
  catalogConflict:
    "The local file changed elsewhere. Reload it and review your changes.",
  catalogBuiltinReadOnly:
    "Built-in libraries are read-only and cannot be modified. Duplicate a built-in library or create a writable library first.",
  modelOutputBlocked:
    "The model service stopped generation because the reply may contain inappropriate content. Review any quoted text or examples and revise your request before trying again.",
  modelContentBlocked:
    "The model service stopped generation due to a content restriction ({reason}). Review the prompt, conversation history, and manuscript context. If ordinary content is repeatedly blocked, contact your model or gateway service. Retrying unchanged content may be blocked again.",
  devRoleError:
    "Unsupported developer role; enable “Disable developer role” in Advanced settings.",
  gatewayTimeout524:
    "The relay gateway timed out waiting for the model response (HTTP 524). Try lowering thinking effort, disabling team parallelism or reducing draw count, splitting large tasks, or switching to a relay/model with streaming keepalive.",
  modelFirstContentTimeout:
    "The model waited more than {window} without returning initial content. Please retry later.",
  modelIdleTimeout:
    "The model returned no new content for more than {window}. Please retry later.",
  conversationStoragePermissionDenied:
    "The user data folder is not writable. Check its permissions ({code}).",
  conversationStorageDiskFull: "The user data disk is full ({code}).",
  conversationStorageLocked:
    "The conversation database is busy. Try again shortly ({code}).",
  conversationStorageCorrupt:
    "The conversation database cannot be read. Keep the user data folder and contact the developer for recovery ({code}).",
  conversationStorageLocationUnavailable:
    "The user data folder or conversation database cannot be opened. Check the folder and disk connection ({code}).",
  conversationStorageIoFailed:
    "The user data disk could not be read or written. Check the disk ({code}).",
  conversationStorageWorkerUnavailable:
    "The conversation storage service could not start ({code}).",
  conversationStorageMigrationFailed:
    "The old conversation import is incomplete. The original records have been retained ({code}).",
  conversationStorageFailed:
    "The local conversation could not be saved or read ({code}).",
  impactChanged:
    "Relationships or deletion impact have changed. Review the latest impact and confirm again.",
  restoreConflict:
    "Related content changed after this edit, so it was not undone. Undo later edits first.",
  restoreUnavailable: "The restore record for this edit no longer exists.",
  targetNotFound: "The target item no longer exists. Refresh and try again.",
  targetExists: "The target already exists. Review it and try again.",
  invalidReference:
    "A referenced item changed or is no longer available. Refresh and try again.",
  invalidOrder: "The item order is no longer valid. Refresh and try again.",
  recordedChapterOrder:
    "Chapters recorded in the continuity ledger keep their position, and other chapters cannot be moved across them.",
  invalidDocumentWrite:
    "The manuscript edit is no longer valid. Generate it again from the latest version.",
  invalidOperationResult:
    "The structure operation returned an invalid result. Refresh and try again.",
  ledgerAuditFailed:
    "The continuity ledger does not match the current chapters. Refresh the workspace and review it before retrying.",
  settingsStillLoading:
    "General settings are still loading. Wait before closing or moving data.",
  settingsNotSaved:
    "General settings have not been saved. Closing or migration was canceled. Try again.",
  languageResourcesFailed:
    "Application language resources could not be loaded. Retry, or reinstall the app if the problem continues.",
  retryStartup: "Reload"
};

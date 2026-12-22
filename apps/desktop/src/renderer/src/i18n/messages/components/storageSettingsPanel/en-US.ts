export default {
  userDataFolder: "User data folder",
  storesHistoryModelsAndKeysAgentSettingsGeneralAnd:
    "Stores history, models and keys, agent settings, general and appearance settings, usage records, custom fonts, and interface preferences.",
  changingTheLocationMigratesExistingDataAndRestartsThe:
    "Changing the location migrates existing data and restarts the app. Data in the original folder is retained.",
  workspaceFolder: "Workspace folder",
  setsTheDefaultLocationForNewAndImportedWorks:
    "Sets the default location for new and imported works, material libraries, and skill libraries.",
  changingWorkspaceLocationDoesNotMoveExistingProjects:
    "Changing this location does not move or affect existing books, material libraries, or skill libraries.",
  storageSettings: "Storage settings",
  reading: "Reading…",
  refreshLocations: "Refresh locations",
  currentLocation: "Current location",
  changeValue: "Change {arg0}",
  restarting: "Restarting…",
  processing: "Processing…",
  changeLocation: "Change location",
  openValue: "Open {arg0}",
  openFolder: "Open folder",
  restoreDefaultValueLocation: "Restore default {arg0} location",
  restoreDefaultLocation: "Restore default location",
  conversationCompactionTitle: "Legacy Conversation Snapshot Compaction",
  conversationCompactionDescription:
    "Earlier versions (v1.9.0 and before) stored redundant full model inputs per subagent call inside the conversation database. Compaction strips only those redundant snapshots while keeping all messages, tool calls, edit proposals, and undo history intact.",
  compactionStatusSkippedNew: "Fresh database (no compaction needed)",
  compactionStatusIdle: "Database clean (no legacy snapshots found)",
  compactionStatusNeeded:
    "Legacy snapshots detected ({calls} calls, ~{reclaimable} reclaimable)",
  compactionStatusRunning:
    "Compacting conversation history ({processed}/{total} sessions)…",
  compactionStatusVerifying:
    "Verifying SQLite integrity and conversation fidelity…",
  compactionStatusSwapping:
    "Swapping in compacted database and retaining backup…",
  compactionStatusCompletedWithBackup:
    "Compacted with backup retained (release backup once verified)",
  compactionStatusBackupReleased: "Compacted and backup space released",
  compactionStatusRolledBack: "Rolled back safely to original backup",
  compactionStatusFailed:
    "Compaction paused or failed (original data untouched; retry anytime)",
  compactionOriginalSize: "Before compaction",
  compactionCurrentSize: "After compaction",
  compactionBackupSize: "Retained backup",
  compactionNetFreedSize: "Net space freed",
  compactionHintBackup:
    "A safety backup (.bak-v190) is kept while you verify history, edit proposals, and exports. Click Release backup space to permanently reclaim full disk space.",
  compactionHintDiskFull:
    "Insufficient free disk space (needs ~{required}, {available} free). Free up disk space and click Retry; normal writing continues working.",
  compactionHintLocked:
    "Another DeepWrite process or open connection is holding the database lock. Close other instances and retry.",
  compactionStartButton: "Compact Legacy Snapshots",
  compactionRetryButton: "Retry Compaction",
  compactionCompactingButton: "Compacting…",
  compactionReleaseBackupButton: "Release Backup Space",
  compactionReleasingBackupButton: "Releasing Backup…",
  backupSectionTitle: "Local backup & migration",
  locationsSectionTitle: "Storage locations",
  compactionSectionTitle: "Space cleanup",
  backupCardTitle: "Local backup & cross-computer migration",
  backupCardDesc:
    "Full cross-computer migration covering workspace data (works, material & custom skill libraries, DW presets, analysis tasks) and user data (agent teams & bindings, model & service configs, workspace agents & templates, preferences, appearance & custom fonts, chat history, and usage).",
  backupMobileNote:
    "Desktop handles .dwbackup.zip export/import; mobile skips full archive import and uses Connect & Sync.",
  exportBtn: "Export backup…",
  importBtn: "Import backup…",
  exportSuccess: "Exported ({count} items, {size})",
  openExportDir: "Open folder",
  exportTitle: "Select data to back up & migrate",
  scopeWorkspaceTitle: "Workspace folder data",
  scopeUserDataTitle: "User data settings & records",
  selectAllEverything: "Select all",
  selectCoreOnly: "Core only",
  groupWorks: "Works",
  groupMaterials: "Material libraries",
  groupSkills: "Custom skills",
  groupPresets: "DW presets",
  groupTeams: "Agent teams",
  groupBundles: "Configs & extended data",
  groupWorkspaceBundles: "Workspace extended data",
  groupUserBundles: "User configs & history",
  teamMembersCount: "{count} members",
  includeApiKeysLabel:
    "Include model & service API keys (re-encrypted with target OS secure storage on import)",
  includeApiKeysHint:
    "The archive will store decrypted API keys. Keep the file private and never share it publicly; uncheck to migrate endpoints and parameters only.",
  optionalTag: "Optional",
  replacesLocalTag: "Replaces local",
  apiKeysIncludedTag: "Includes API keys",
  bundleModelConfigsTitle: "Model & service configs",
  bundleModelConfigsDesc:
    "Custom text models & default model, voice STT/TTS models, image models, and web search",
  bundleWorkspaceAgentsTitle: "Workspace & agent configs",
  bundleWorkspaceAgentsDesc:
    "Workspace and library agents, extra analysis presets, and new-book templates",
  bundlePreferencesTitle: "Preferences, appearance & custom fonts",
  bundlePreferencesDesc:
    "General, body text, context, more-features layout, theme, and installed custom fonts",
  bundleWorkspaceAnalysisTitle: "Analysis sources, decomposition jobs & packs",
  bundleWorkspaceAnalysisDesc:
    "Short/long book analysis sources, decomposition jobs, and long material packs in workspace",
  bundleConversationHistoryTitle: "Conversation history",
  bundleConversationHistoryDesc:
    "SQLite snapshot of local chats; importing replaces the local database while keeping a safety backup",
  bundleUsageRecordsTitle: "Model & media usage records",
  bundleUsageRecordsDesc: "Token usage ledger, voice and image usage records",
  bundleItemCountHint: "{count} entries",
  importIncludesApiKeysNote:
    "This backup includes API keys; they will be encrypted using this machine's secure storage during import.",
  importConversationReplaceWarn:
    "Conversation history is selected: importing will replace the local chat database (the existing database will be backed up automatically).",
  importApiKeysSummary: "; imported {imported} API keys",
  importApiKeysSkippedSummary: " ({skipped} keys skipped)",
  selectAll: "Select all",
  clearAll: "Clear",
  depHint: "Linked: {list}",
  unavailableWarn:
    "These projects have incomplete files and can't be exported yet. Open them to repair, then try again: {list}",
  missingDepWarn:
    "Unselected linked libraries (skipped on import if missing): {list}",
  emptyTag: "Empty",
  unboundTag: "Unbound",
  selectedStats: "{count} selected · ~{size}",
  exportStart: "Export file…",
  exporting: "Exporting…",
  cancelExport: "Cancel",
  emptyInventory: "No works, libraries, presets, teams, or configs to export.",
  importTitle: "Import local backup",
  metaLine: "{file} · {platform} · {time}",
  spaceOk: "Needs ~{need}, {avail} free",
  spaceLow: "Low disk space: needs ~{need}, {avail} free",
  conflictPolicy: "Same-ID conflict policy",
  policyKeepBoth: "Keep both (recommended)",
  policyReplace: "Overwrite local same-ID items",
  replaceWarn: "Overwriting permanently replaces existing local same-ID items.",
  replaceConfirmBody:
    "Overwrite {count} existing local items? Original data cannot be recovered.",
  replaceConfirmBtn: "Overwrite",
  stNew: "New",
  stConflict: "Conflict",
  stIdentical: "Identical",
  stBuiltin: "Built-in skipped",
  titleWarn: "Same title exists",
  startImport: "Import ({count} items)",
  importing: "Importing…",
  close: "Close",
  cancel: "Cancel",
  loadFailed: "Failed to read backup data.",
  importDone:
    "Imported: {added} new, {dup} kept copies, {rep} replaced, {skip} skipped; {dangling} dangling links cleared.",
  platDarwin: "macOS",
  platWin: "Windows",
  platLinux: "Linux",
  errBusy: "Another run or storage task is active.",
  errWorkspace: "Choose a workspace folder first.",
  errSpace: "Insufficient free disk space.",
  errPlotStageLimit:
    "Importing would bring the total to {count} plot stages, above the limit of {limit}. Remove unused custom stages and try again.",
  errInconsistent: "Project files incomplete; open to repair first.",
  errInconsistentProject:
    "“{title}” has incomplete files; open it to repair before exporting.",
  errInvalidArchive: "Backup package is invalid or corrupted.",
  errChecksum: "Backup checksum mismatch; please re-export.",
  errVersion: "Backup format is newer than this app.",
  errExpired: "Preview expired or archive changed; pick again.",
  errTargetChanged: "Local items changed after preview; pick again.",
  errSwitch: "Import switch failed; local data rolled back safely.",
  errCanceled: "Export canceled.",
  errFailed: "Backup operation failed."
};

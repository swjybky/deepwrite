export default {
  exportType: "Export type",
  publishExport: "Publish export",
  publishExportDesc: "Export formatted documents for reading or publishing",
  migrationShare: "Migration & share",
  migrationShareDesc:
    "Package the underlying book data into a ZIP archive ready to import anywhere",
  shareScope: "Share scope",
  exportBookOnly: "Export book only",
  exportBookOnlyDesc:
    "Export this book's underlying folder as a single ZIP archive",
  exportAll: "Export all",
  exportAllDesc:
    "Bundle this book with linked materials, skills, bound agent teams, and team DW presets",
  scopeBookOnlyNotice:
    "Packages this book's complete underlying folder into a single ZIP archive. Unzip for the original folder or import directly via Import Existing Work.",
  scopeAllNotice:
    "Packages this book together with its linked non-builtin material libraries, skill libraries, explicitly bound agent teams, and associated DW presets into one ZIP archive.",
  scopeAllDetail:
    "Includes only current document versions. Skips empty custom plot stages disabled for this book. Built-in skill libraries and teams stay linked.",
  selectArchiveLocation: "Choose save location",
  exportingArchive: "Packaging…",
  loadingSummary: "Inspecting linked resources…",
  summaryError: "Could not inspect linked resources. You can still export.",
  bundleOverview: "Included in this bundle",
  itemBook: "Book",
  itemMaterials: "Linked materials",
  itemSkills: "Linked skills",
  itemTeams: "Bound agent teams",
  itemPresets: "Team DW presets",
  noneLinked: "None",
  listSeparator: ", ",
  countUnit: "{count} items",
  builtinTeamsPreserved:
    "{count} built-in team binding(s) will also be preserved",
  exportBookSuccess: 'Exported "{title}" archive ({size}).',
  exportAllSuccess:
    'Exported "{title}" full share bundle ({size}: {materials} materials, {skills} skills, {teams} teams, {presets} DW presets).',
  exportFailed: "Failed to export migration archive.",
  unavailableInBrowser:
    "Migration export is only available in the DeepWrite desktop app.",
  importTitle: "Import migration & share archive",
  importEyebrow: "Workspace",
  packageBookOnly: "Book-only archive",
  packageFullBundle: "Full share bundle",
  metaExportedAt: "Exported: {time}",
  metaPlatform: "Platform: {platform}",
  metaSize: "Size: {size}",
  platWin: "Windows",
  platDarwin: "macOS",
  platLinux: "Linux",
  diskInsufficient:
    "Insufficient disk space (requires ~{required}, available {available}). Free up space before importing.",
  groupBook: "Book (required)",
  groupMaterials: "Linked material libraries",
  groupSkills: "Linked skill libraries",
  groupTeams: "Bound agent teams",
  groupPresets: "Team DW presets",
  subtypeShort: "Short story",
  subtypeScript: "Screenplay",
  subtypeLong: "Novel",
  subtypeAcademic: "Academic",
  subtypeMystery: "Mystery",
  stNew: "New",
  stConflictId: "ID conflict",
  stConflictName: "Name conflict",
  stIdentical: "Identical (skip)",
  stBuiltin: "Built-in (skip)",
  titleCollisionHint: "Same title exists locally",
  existingMatchHint: "Local match: {name}",
  teamPresetsBadge: "{count} preset(s)",
  presetVersionBadge: "v{version}",
  conflictPolicyLegend:
    "{count} selected item(s) conflict with existing local data",
  policyKeepBoth: "Keep both (recommended)",
  policyKeepBothDesc:
    "Assign new IDs and copy names to conflicting items without overwriting local data.",
  policyReplace: "Replace existing",
  policyReplaceDesc:
    "Overwrite matching local items with the contents from this archive.",
  replaceDangerBanner:
    "Warning: Replace mode will permanently overwrite {count} existing local item(s). This cannot be undone.",
  replaceConfirmBody:
    "Overwrite {count} existing local item(s)? This action cannot be undone.",
  replaceConfirmBtn: "Overwrite and import",
  selectAll: "Select all",
  clearAll: "Clear",
  summarySelected: "Import book + {count} linked resource(s)",
  summaryBookOnly: "Import 1 book",
  cancel: "Cancel",
  confirmImport: "Import",
  importing: "Importing…",
  importSuccess:
    'Imported "{title}" (materials +{materials}, skills +{skills}, teams +{teams}, DW presets +{presets}).',
  importBookOnlySuccess: 'Imported "{title}".',
  importIdenticalSuccess:
    '"{title}" is already identical to your local copy; nothing to duplicate.',
  importFailed: "Failed to import migration archive.",
  close: "Close"
};

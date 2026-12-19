import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

const configuredMaxWorkers = process.env.DEEPWRITE_TEST_MAX_WORKERS;
const maxWorkers =
  configuredMaxWorkers === undefined ? undefined : Number(configuredMaxWorkers);
if (
  maxWorkers !== undefined &&
  (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1)
) {
  throw new Error("DEEPWRITE_TEST_MAX_WORKERS must be a positive integer.");
}

// Durable filesystem, SQLite, and native diagnostics run on one worker.
// In-memory unit tests keep the normal timeout and parallel scheduling.
const diskIntegrationTests = [
  "apps/desktop/src/utilities/book-images/*.test.ts",
  "apps/desktop/src/utilities/mystery-store/*.integration.test.ts",
  "apps/desktop/src/main/book-images/*.test.ts",
  "apps/desktop/src/main/academic-manuscript-export.test.ts",
  "apps/desktop/src/main/short-manuscript-export.integration.test.ts",
  "apps/desktop/src/main/mystery-bundle-export.integration.test.ts",
  "apps/desktop/src/utilities/document-versions/*.integration.test.ts",
  "apps/desktop/src/utilities/manual-revisions/*.integration.test.ts",
  "apps/desktop/src/extras/cloud-backup/catalog-reader.test.ts",
  "tools/i18n-resources.test.mjs",
  "apps/desktop/src/extras/external-control/settings-commands.test.ts",
  "apps/desktop/src/main/agent-team-book-binding.test.ts",
  "apps/desktop/src/main/builtin-agent-prompts.test.ts",
  "apps/desktop/src/main/development-profile.test.ts",
  "apps/desktop/src/main/marketplace-backup.test.ts",
  "apps/desktop/src/extras/agent-team-marketplace/client.test.ts",
  "apps/desktop/src/extras/agents/chat/chat-config.test.ts",
  "apps/desktop/src/extras/agents/config-store*.test.ts",
  "apps/desktop/src/extras/agents/short-style-prompt.test.ts",
  "apps/desktop/src/extras/agents/sources/long-book-source-reader.test.ts",
  "apps/desktop/src/utilities/long-book-sources/long-book-source-store.test.ts",
  "apps/desktop/src/extras/agents/sources/short-book-source-commands.test.ts",
  "apps/desktop/src/extras/book-identity/cover-protocol.test.ts",
  "apps/desktop/src/extras/cloud-backup/identity.test.ts",
  "apps/desktop/src/extras/cloud-backup/service.test.ts",
  "apps/desktop/src/extras/device-sync/conversations/conversation-sync.test.ts",
  "apps/desktop/src/extras/device-sync/local-storage.test.ts",
  "apps/desktop/src/extras/external-control/bridge-connection.test.ts",
  "apps/desktop/src/extras/external-control/client-approval.test.ts",
  "apps/desktop/src/extras/external-control/control-lifecycle.test.ts",
  "apps/desktop/src/extras/external-control/control-server.test.ts",
  "apps/desktop/src/extras/external-control/academic-control.test.ts",
  "apps/desktop/src/extras/external-control/catalog-structure-tools.test.ts",
  "apps/desktop/src/extras/external-control/long-structure-tools.test.ts",
  "apps/desktop/src/extras/external-control/book-settings-tools.test.ts",
  "apps/desktop/src/extras/external-control/read-tools.test.ts",
  "apps/desktop/src/extras/external-control/write-tools.test.ts",
  "apps/desktop/src/extras/external-control/run-tools.test.ts",
  // Real virtual-directory trees, share archives and on-disk stores: on a
  // loaded Windows runner these ran 4-6x slower next to the parallel workers
  // and overran their timeouts, so they get the single disk worker like
  // their siblings.
  "apps/desktop/src/extras/virtual-directory/sync-engine.test.ts",
  "apps/desktop/src/extras/virtual-directory/book-projector.test.ts",
  "apps/desktop/src/utilities/book-share/book-share.test.ts",
  "apps/desktop/src/utilities/work-graphs/store.test.ts",
  "apps/desktop/src/extras/device-sync/agent-desktop-sync.test.ts",
  "apps/desktop/src/main/*-config-store*.test.ts",
  "apps/desktop/src/main/agent-settings-concurrency.test.ts",
  "apps/desktop/src/main/agent-team-package-service.test.ts",
  "apps/desktop/src/main/app-alert-store.test.ts",
  "apps/desktop/src/main/appearance-font-protocol.test.ts",
  "apps/desktop/src/main/appearance-font-store.test.ts",
  "apps/desktop/src/main/appearance-service.test.ts",
  "apps/desktop/src/main/book-template-store.test.ts",
  "apps/desktop/src/main/configuration-profile.test.ts",
  "apps/desktop/src/main/builtin-subagent-config.test.ts",
  "apps/desktop/src/main/team-management.integration.test.ts",
  "apps/desktop/src/main/deepwrite-free-model-config.test.ts",
  "apps/desktop/src/main/deepwrite-site-official-model-store.test.ts",
  "apps/desktop/src/main/external-library-import.test.ts",
  "apps/desktop/src/main/general-settings-preload.integration.test.ts",
  "apps/desktop/src/main/general-settings-store.test.ts",
  "apps/desktop/src/main/installation-directory-guard.test.ts",
  "apps/desktop/src/main/update-service-install.test.ts",
  "apps/desktop/src/main/ipc/book-template-commands.test.ts",
  "apps/desktop/src/main/ipc/site-official-model-protocol.integration.test.ts",
  "apps/desktop/src/main/ipc/site-official-public-catalog.integration.test.ts",
  "apps/desktop/src/main/library-package-export.test.ts",
  "apps/desktop/src/main/long-manuscript-export.test.ts",
  "apps/desktop/src/main/marketplace-client.test.ts",
  "apps/desktop/src/main/marketplace-session.test.ts",
  "apps/desktop/src/main/marketplace-email.test.ts",
  "apps/desktop/src/main/marketplace-publication.test.ts",
  "apps/desktop/src/main/material-run-context.bodies.test.ts",
  "apps/desktop/src/main/model-config-persistence.migration.test.ts",
  "apps/desktop/src/main/model-config-sync.test.ts",
  "apps/desktop/src/main/public-service-network.test.ts",
  "apps/desktop/src/main/smoke-conversation.test.ts",
  "apps/desktop/src/main/smoke-model-config.test.ts",
  "apps/desktop/src/main/software-token-usage-reporter.test.ts",
  "apps/desktop/src/main/startup-log.test.ts",
  "apps/desktop/src/main/subagent-call-journal.test.ts",
  "apps/desktop/src/main/storage-bootstrap.test.ts",
  "apps/desktop/src/main/storage-settings-service.test.ts",
  "apps/desktop/src/main/voice/voice-persistence.test.ts",
  "apps/desktop/src/main/voice/voice-service.test.ts",
  "apps/desktop/src/main/web-search/web-search-commands.test.ts",
  "apps/desktop/src/main/web-search/web-search-key-import.test.ts",
  "apps/desktop/src/main/web-search/web-search-service.test.ts",
  "apps/desktop/src/main/web-search/web-search-tester.test.ts",
  "apps/desktop/src/main/workspace-directory-store.test.ts",
  "apps/desktop/src/utilities/book-identity/commands.test.ts",
  "apps/desktop/src/utilities/book-identity/store.test.ts",
  "apps/desktop/src/utilities/catalog-store.test.ts",
  "apps/desktop/src/utilities/conversation-export/file-store.test.ts",
  "apps/desktop/src/utilities/conversation-storage/profile-relocation.integration.test.mjs",
  "apps/desktop/src/utilities/device-sync-ledger.test.ts",
  "apps/desktop/src/utilities/file-read-permissions.test.ts",
  "apps/desktop/src/utilities/legacy-book-import.test.ts",
  "apps/desktop/src/utilities/library-management-service.test.ts",
  "apps/desktop/src/utilities/library-package/scan-source.test.ts",
  "apps/desktop/src/utilities/revision-analysis.integration.test.ts",
  "apps/desktop/src/utilities/validated-file-read-cache.test.ts",
  "apps/desktop/src/utilities/write-claw-long-sync.test.ts",
  "tools/linux-package-files.test.mjs",
  "tools/package-runtime-archive.test.mjs",
  "tools/prepare-release-assets.test.mjs",
  "tools/publish-release-assets.test.mjs",
  "tools/release-environment.test.mjs",
  "tools/smoke-workspace.test.mjs",
  "tools/windows-electron-archive.test.mjs",
  "tools/windows-runtime-architecture.test.mjs",
  "tools/diagnose-public-service.test.mjs",
  "apps/desktop/src/main/model-usage-store.test.ts",
  "apps/desktop/src/main/image/image-persistence.test.ts",
  "apps/desktop/src/main/image/image-service*.test.ts",
  "apps/desktop/src/utilities/storage-migration.test.ts",
  "apps/desktop/src/utilities/project-transaction*.test.ts",
  "apps/desktop/src/utilities/project-transaction/**/*.test.ts",
  "apps/desktop/src/utilities/long-project-store*.test.ts",
  "apps/desktop/src/utilities/long-project-catalog*.test.ts",
  "apps/desktop/src/utilities/long-project-duplicate.test.ts",
  "apps/desktop/src/utilities/long-workspace*.test.ts",
  "apps/desktop/src/utilities/long-continuation-import.test.ts",
  "apps/desktop/src/utilities/long-import-integration.test.ts",
  "apps/desktop/src/utilities/long-search-pagination.test.ts",
  "apps/desktop/src/utilities/long-material-pack/*.test.ts",
  "apps/desktop/src/utilities/folder-catalog-store*.test.{ts,mjs}",
  "apps/desktop/src/utilities/folder-catalog-duplicate.test.ts",
  "apps/desktop/src/utilities/folder-catalog-marketplace.test.ts",
  "apps/desktop/src/utilities/folder-catalog-writing-context.test.ts",
  "apps/desktop/src/utilities/agent-writing-read.integration.test.ts",
  "apps/desktop/src/utilities/antigravity-mapping.test.ts",
  "apps/desktop/src/utilities/material-query-service.test.ts",
  "apps/desktop/src/utilities/device-sync-{initialization,workspace,plot-stages,recovery,interrupted-decomposition}.test.ts",
  "apps/desktop/src/extras/device-sync/initialization-workspace.test.ts",
  "apps/desktop/src/extras/agents/sources/long-book-source-commands.test.ts",
  ...[
    "briefs",
    "character-failure-recovery",
    "creation-recovery",
    "evidence-validation",
    "generated-record-storage",
    "job-state-store",
    "query",
    "read-cache",
    "source-version",
    "update-models",
    "usage-guard",
    "workflow-replanning"
  ].map(
    (name) =>
      `apps/desktop/src/utilities/long-book-decomposition/${name}.test.ts`
  ),
  "apps/desktop/src/utilities/conversation-history-*.integration.test.mjs",
  "apps/desktop/src/utilities/conversation-long-prompt.integration.test.mjs",
  "apps/desktop/src/utilities/conversation-exit.test.mjs",
  "apps/desktop/src/utilities/renderer-state-store.test.ts",
  "tools/renderer-state-history-migration.test.mjs",
  "apps/desktop/src/utilities/local-backup/local-backup.test.ts",
  "apps/desktop/src/extras/external-control/resilience.test.ts",
  "apps/desktop/src/utilities/folder-catalog-builtin.test.ts",
  ...[
    "bootstrap-gate",
    "capacity",
    "runtime-recovery",
    "offline-repair",
    "migration-capacity",
    "message-projection",
    "legacy-replay-recovery",
    "legacy-snapshot-compaction",
    "legacy-snapshot-compaction.high-risk",
    "worker-client",
    "legacy-migration-relocation",
    "legacy-file-migration",
    "staging",
    "sync-sessions",
    "database"
  ].map(
    (name) => `apps/desktop/src/utilities/conversation-storage/${name}.test.ts`
  )
];

const workspaceRoot = fileURLToPath(new URL(".", import.meta.url));
const packageScope =
  process.cwd() ===
  fileURLToPath(new URL("./packages/contracts", import.meta.url))
    ? "packages/contracts/"
    : process.cwd() ===
        fileURLToPath(new URL("./apps/desktop", import.meta.url))
      ? "apps/desktop/"
      : "";
const testFiles =
  packageScope === "packages/contracts/"
    ? ["packages/contracts/**/*.test.ts"]
    : [
        "packages/**/*.test.ts",
        "tools/**/*.test.mjs",
        "apps/desktop/src/main/**/*.test.ts",
        "apps/desktop/src/utilities/**/*.test.{ts,mjs}",
        "apps/desktop/src/extras/**/*.test.ts",
        "apps/desktop/src/renderer/**/*.test.ts"
      ];

export default defineConfig({
  root: workspaceRoot,
  resolve: {
    alias: {
      "vitest-environment-deepwrite-renderer": fileURLToPath(
        new URL(
          "./apps/desktop/src/test-utils/rendererEnvironment.ts",
          import.meta.url
        )
      )
    }
  },
  plugins: [
    vue({
      template: {
        // Public-root SVG image URLs remain URLs; importing them creates
        // synthetic file:///app-icon.png modules that are invalid on Windows.
        transformAssetUrls: { tags: { image: [] } }
      }
    })
  ],
  test: {
    maxWorkers,
    // A failed suite already blocks packaging; avoid running the slow
    // disk project afterwards just to report the same failed verification.
    // Verify CI sets 0 so one Windows run reports every failure at once.
    bail: process.env.DEEPWRITE_TEST_BAIL
      ? Number(process.env.DEEPWRITE_TEST_BAIL)
      : process.env.CI === "true"
        ? 1
        : 0,
    globalSetup: ["./tools/setup-i18n-fixtures.ts"],
    setupFiles: ["./tools/setup-renderer-i18n.ts"],
    environment: "node",
    // Separate regular and disk integration phases so expensive durable
    // writes do not compete with other workers, especially on Windows.
    projects: [
      {
        extends: true,
        test: {
          name: "regular",
          include: testFiles.filter((pattern) =>
            pattern.startsWith(packageScope)
          ),
          exclude: [...configDefaults.exclude, ...diskIntegrationTests],
          // Plenty of regular suites still touch the real filesystem
          // (mkdtemp fixtures, ZIP exports). On a loaded Windows runner,
          // where file I/O is several times slower, the 5s default made a
          // different one of them time out on every run. The limit only
          // decides how long a stalled test may run; nothing else changes.
          testTimeout: process.platform === "win32" ? 30_000 : 5_000,
          sequence: { groupOrder: 0 }
        }
      },
      {
        extends: true,
        test: {
          name: "disk-integration",
          include: diskIntegrationTests.filter((pattern) =>
            pattern.startsWith(packageScope)
          ),
          maxWorkers: 1,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          sequence: { groupOrder: 1 }
        }
      }
    ]
  }
});

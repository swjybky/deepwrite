import { join } from "node:path";
import { toJsonFileText } from "@deepwrite/shared";
import { writeFileAtomic } from "@deepwrite/shared/node";
import type { ExternalAgentRuntime } from "@deepwrite/contracts";
import { mappingLocation, readMappedFile } from "./antigravity-mapping";
import {
  buildAntigravityHooksConfig,
  ANTIGRAVITY_READ_FILE_HOOK_FLAG,
  ANTIGRAVITY_TEAM_HOOK_FLAG,
  formatAntigravityHookCommand
} from "./antigravity-read-file";

let configWrite = Promise.resolve();

export function prepareAntigravityToolDirectory({
  home,
  bridgeCommand,
  bridgeEntry
}: Pick<
  Extract<ExternalAgentRuntime, { provider: "antigravity" }>,
  "home" | "bridgeCommand" | "bridgeEntry"
>) {
  const ready = configWrite.then(async () => {
    const mcpPath = (await mappingLocation(
      home,
      "writing-tools/.agents/mcp_config.json",
      true
    ))!;
    const mcpConfig = toJsonFileText({
      mcpServers: {
        deepwrite_work: {
          command: bridgeCommand,
          args: [bridgeEntry],
          env: { ELECTRON_RUN_AS_NODE: "1" }
        }
      }
    });
    if ((await readMappedFile(mcpPath))?.toString("utf8") !== mcpConfig)
      await writeFileAtomic(mcpPath, mcpConfig);

    const hooksPath = (await mappingLocation(
      home,
      "writing-tools/.agents/hooks.json",
      true
    ))!;
    const hooksConfig = toJsonFileText(
      buildAntigravityHooksConfig(
        formatAntigravityHookCommand(
          bridgeCommand,
          bridgeEntry,
          ANTIGRAVITY_READ_FILE_HOOK_FLAG
        ),
        formatAntigravityHookCommand(
          bridgeCommand,
          bridgeEntry,
          ANTIGRAVITY_TEAM_HOOK_FLAG
        )
      )
    );
    if ((await readMappedFile(hooksPath))?.toString("utf8") !== hooksConfig)
      await writeFileAtomic(hooksPath, hooksConfig);
  });
  configWrite = ready.catch(() => undefined);
  return ready.then(() => join(home, "writing-tools"));
}

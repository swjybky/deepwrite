import { join } from "node:path";
import { toJsonFileText } from "@deepwrite/shared";
import { writeFileAtomic } from "@deepwrite/shared/node";
import type { ExternalAgentRuntime } from "@deepwrite/contracts";
import { mappingLocation, readMappedFile } from "./antigravity-mapping";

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
    const path = (await mappingLocation(
      home,
      "writing-tools/.agents/mcp_config.json",
      true
    ))!;
    const config = toJsonFileText({
      mcpServers: {
        deepwrite_work: {
          command: bridgeCommand,
          args: [bridgeEntry],
          env: { ELECTRON_RUN_AS_NODE: "1" }
        }
      }
    });
    if ((await readMappedFile(path))?.toString("utf8") !== config)
      await writeFileAtomic(path, config);
  });
  configWrite = ready.catch(() => undefined);
  return ready.then(() => join(home, "writing-tools"));
}

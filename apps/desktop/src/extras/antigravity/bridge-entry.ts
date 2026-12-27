import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import {
  ANTIGRAVITY_READ_FILE_HOOK_FLAG,
  ANTIGRAVITY_TEAM_HOOK_FLAG,
  ANTIGRAVITY_TEAM_HOOK_OUTPUT,
  runAntigravityReadFileHook
} from "../../utilities/antigravity-read-file.ts";

if (process.argv.includes(ANTIGRAVITY_READ_FILE_HOOK_FLAG)) {
  void runAntigravityReadFileHook(process.stdin, process.stdout);
} else if (process.argv.includes(ANTIGRAVITY_TEAM_HOOK_FLAG)) {
  process.stdout.write(JSON.stringify(ANTIGRAVITY_TEAM_HOOK_OUTPUT));
} else {
  const endpoint = process.env.DEEPWRITE_AG_MCP_SOCKET;
  const tokenFile = process.env.DEEPWRITE_AG_MCP_TOKEN_FILE;
  const token = tokenFile ? readFileSync(tokenFile, "utf8") : undefined;
  if (!endpoint || !token)
    throw new Error("DeepWrite Antigravity bridge requires an active run.");

  const socket = createConnection(endpoint);
  socket.on("error", () => {
    process.exitCode = 1;
  });
  socket.on("close", () => {
    process.stdin.unpipe(socket);
    process.stdin.pause();
  });
  socket.once("connect", () => {
    socket.write(`${token}\n`);
    socket.pipe(process.stdout);
    process.stdin.pipe(socket);
  });
}

import { createConnection } from "node:net";

const endpoint = process.env.DEEPWRITE_AG_MCP_SOCKET;
const token = process.env.DEEPWRITE_AG_MCP_TOKEN;
delete process.env.DEEPWRITE_AG_MCP_TOKEN;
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

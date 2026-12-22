/**
 * Preloaded launcher that runs the installed Codex CLI against a local model.
 * Only the signed-in account, its model list and the model endpoint are
 * replaced. Config parsing, role loading, subagents and MCP calls stay real.
 */
import { spawn } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";

const { DW_TEST_CODEX, DW_TEST_MODEL_URL, NODE_OPTIONS, ...env } = process.env;
void NODE_OPTIONS;
const command = basename(process.argv[1]!);
const args = process.argv.slice(2);

const answers: Record<string, object> = {
  "account/read": {
    userId: "user-1",
    requiresOpenaiAuth: true,
    account: {
      type: "chatgpt",
      email: "sample@example.invalid",
      planType: "plus"
    }
  },
  "model/list": {
    data: [
      {
        model: "model-1",
        displayName: "Model",
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }]
      }
    ],
    nextCursor: null
  },
  "account/rateLimits/read": {}
};

const child =
  command === "app-server"
    ? spawn(DW_TEST_CODEX!, [command, ...args], {
        env,
        stdio: ["pipe", "pipe", "ignore"]
      })
    : spawn(
        DW_TEST_CODEX!,
        [
          command,
          "--config",
          `openai_base_url="${DW_TEST_MODEL_URL}"`,
          ...args
        ],
        {
          env: { ...env, CODEX_API_KEY: "offline-test" },
          stdio: ["inherit", "inherit", "inherit"]
        }
      );

if (child.stdin && child.stdout) {
  const methods = new Map<number, string>();
  createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, method } = JSON.parse(line);
      if (id !== undefined) methods.set(id, method);
      child.stdin!.write(line + "\n");
    })
    .on("close", () => child.stdin!.end());
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    const answer = answers[methods.get(message.id) ?? ""];
    process.stdout.write(
      (answer ? JSON.stringify({ id: message.id, result: answer }) : line) +
        "\n"
    );
  });
}
process.on("SIGTERM", () => child.kill());
const code = await new Promise<number>((resolve) =>
  child.once("close", (value) => resolve(value ?? 1))
);
await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
process.exit(code);

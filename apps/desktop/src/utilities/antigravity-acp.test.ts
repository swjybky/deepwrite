import { expect, it } from "vitest";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  antigravityEnvironment,
  readAntigravityCatalog,
  verifyAntigravityAccount
} from "./antigravity-acp";

it("removes provider environment and uses the isolated temp directory", () => {
  expect(
    antigravityEnvironment("/synthetic/tmp", {
      PATH: "/synthetic/bin",
      GEMINI_HOME: "/not-used",
      GOOGLE_TOKEN: "invalid",
      AGY_FLAG: "1",
      AGY_CLI_DISABLE_AUTO_UPDATE: "false",
      AGY_ACP_FORCE_FILE_STORAGE: "1",
      ANTIGRAVITY_MODE: "auto",
      BROWSER: "unsupported",
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: "--no-warnings",
      TMPDIR: "/another/temp"
    })
  ).toEqual({
    PATH: "/synthetic/bin",
    TMPDIR: "/synthetic/tmp",
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    NO_PROXY: "localhost,127.0.0.1,::1",
    no_proxy: "localhost,127.0.0.1,::1",
    ...(process.platform === "win32"
      ? { TMP: "/synthetic/tmp", TEMP: "/synthetic/tmp" }
      : {})
  });
});

it("uses PAC only for proxy variables not already configured and preserves credential text", () => {
  const proxyUrl = "http://user:fake%3Apass@proxy.example:8123";
  expect(
    antigravityEnvironment(
      "/tmp",
      {
        https_proxy: "http://override.example:5000",
        NO_PROXY: "local.example,localhost"
      },
      proxyUrl
    )
  ).toMatchObject({
    https_proxy: "http://override.example:5000",
    HTTP_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    ALL_PROXY: proxyUrl,
    all_proxy: proxyUrl,
    NO_PROXY: "local.example,localhost,127.0.0.1,::1",
    no_proxy: "local.example,localhost,127.0.0.1,::1"
  });
  expect(
    antigravityEnvironment("/tmp", { https_proxy: "" }, proxyUrl)
  ).not.toHaveProperty("HTTPS_PROXY");
});

it("reports a subprocess spawn failure without exposing the executable or error", async () => {
  const cwd = await realpath(tmpdir());
  expect(
    await readAntigravityCatalog({
      executable: join(cwd, "dw-synthetic-acp-missing"),
      cwd,
      home: cwd,
      tmp: cwd
    })
  ).toEqual({ state: "failed", reason: "spawn_failed" });
});

it.skipIf(process.platform === "win32")(
  "uses ACP once per catalog and discovers thought levels for each actual model",
  async () => {
    const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-fake-acp-"));
    try {
      const executable = join(cwd, "synthetic-acp");
      await writeFile(
        executable,
        `#!/usr/bin/env node
const readline = require('node:readline');
const cli = process.argv.slice(2);
if (!cli.includes('acp') || !cli.includes('--gemini-dir=' + process.cwd()) || !cli.includes('--app-data-dir=antigravity-acp') || !cli.includes('--sandbox')) process.exit(1);
const configOptions = (model) => [
  { id: 'model', type: 'select', currentValue: model, options: [{ value: 'first', name: 'First' }, { value: 'second', name: 'Second' }] },
  { id: 'thought_level', type: 'select', currentValue: model === 'first' ? 'low' : 'xhigh', options: model === 'first' ? [{ value: 'low', name: 'Low' }] : [{ value: 'xhigh', name: 'Extra High' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  let result;
  if (method === 'initialize' && params.clientCapabilities.terminal === false && params.clientCapabilities.fs.readTextFile === false) result = { protocolVersion: 1, agentInfo: { version: '0.0.0-synthetic' } };
  else if (method === 'session/new') result = { sessionId: 'synthetic-session', configOptions: configOptions('first') };
  else if (method === 'session/set_config_option') result = { configOptions: configOptions(params.value) };
  else if (method === 'session/close') result = {};
  else process.exit(1);
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
});
`,
        { mode: 0o700 }
      );
      expect(
        await readAntigravityCatalog({ executable, cwd, home: cwd, tmp: cwd })
      ).toEqual({
        state: "ready",
        models: [
          {
            id: "first",
            name: "First",
            defaultThoughtLevel: "low",
            thoughtLevels: [{ id: "low", name: "Low" }]
          },
          {
            id: "second",
            name: "Second",
            defaultThoughtLevel: "xhigh",
            thoughtLevels: [{ id: "xhigh", name: "Extra High" }]
          }
        ]
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
);

it.skipIf(process.platform === "win32").each([
  [{ code: -32000, message: "Synthetic auth failure" }, "sign_in_required"],
  [
    {
      code: -32603,
      message: "No browser is available here: synthetic failure"
    },
    "sign_in_required"
  ],
  [{ code: -32603, message: "dial tcp: proxy connection refused" }, "network"],
  [{ code: -32603, message: "Synthetic internal failure" }, "acp_error"],
  [null, undefined]
])(
  "classifies ACP account failures and discards session metadata during successful verification (%#)",
  async (error, expected) => {
    const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-ag-account-"));
    try {
      const executable = join(cwd, "synthetic-acp");
      await writeFile(
        executable,
        `#!/usr/bin/env node
const { createInterface } = require('node:readline');
const { appendFileSync } = require('node:fs');
if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== 'true') process.exit(1);
const failure = ${JSON.stringify(error)};
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  appendFileSync('methods', method + '\\n');
  const payload = method === 'initialize' ? { result: { protocolVersion: 1 } } : failure ? { error: failure } : { result: { sessionId: 'synthetic', configOptions: [{ ignored: true }] } };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\\n');
});
`,
        { mode: 0o700 }
      );
      const input = { executable, cwd, home: cwd, tmp: cwd };
      await expect(verifyAntigravityAccount(input)).resolves.toEqual(
        expected ? { state: "failed", reason: expected } : { state: "verified" }
      );
      expect(await readFile(join(cwd, "methods"), "utf8")).toBe(
        "initialize\nsession/new\n"
      );
      if (expected)
        await expect(readAntigravityCatalog(input)).resolves.toEqual({
          state: "failed",
          reason: expected
        });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
);

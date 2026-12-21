import { expect, it } from "vitest";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile
} from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseAntigravityAccountEmailFromLog,
  readAntigravityAccountEmail
} from "./antigravity-account-email";
import {
  AcpConnection,
  AcpRequestError,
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
      DEEPWRITE_AG_MCP_SOCKET: "stale",
      DEEPWRITE_AG_MCP_TOKEN_FILE: "stale.token",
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

it("overrides inherited proxy variables with freshly resolved proxyUrl and preserves credential text", () => {
  const proxyUrl = "http://user:fake%3Apass@proxy.example:8123";
  expect(
    antigravityEnvironment(
      "/tmp",
      {
        https_proxy: "http://stale.example:5000",
        HTTP_PROXY: "http://stale.example:5000",
        All_Proxy: "socks5h://stale.example:5001",
        NO_PROXY: "local.example,localhost"
      },
      proxyUrl
    )
  ).toMatchObject({
    HTTPS_PROXY: proxyUrl,
    https_proxy: proxyUrl,
    HTTP_PROXY: proxyUrl,
    http_proxy: proxyUrl,
    ALL_PROXY: proxyUrl,
    all_proxy: proxyUrl,
    NO_PROXY: "local.example,localhost,127.0.0.1,::1",
    no_proxy: "local.example,localhost,127.0.0.1,::1"
  });
  expect(
    antigravityEnvironment("/tmp", { https_proxy: "" }, proxyUrl)
  ).toMatchObject({
    HTTPS_PROXY: proxyUrl,
    https_proxy: proxyUrl
  });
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

it("waits for the ACP process tree to stop before close resolves", async () => {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-acp-tree-"));
  let acp: AcpConnection | undefined;
  try {
    await writeFile(
      join(cwd, "listener.cjs"),
      `
const server = require('node:net').createServer(socket => socket.end());
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
setTimeout(() => process.exit(), 15000).unref();
`
    );
    await writeFile(
      join(cwd, "acp"),
      `
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const child = require('node:child_process').fork('listener.cjs', [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  child.once('message', port => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(line).id, result: { port } }) + '\\n'));
});
`
    );
    acp = new AcpConnection({
      executable: process.execPath,
      home: cwd,
      cwd,
      tmp: cwd
    });
    const { port } = await acp.initialize();
    const socket = createConnection(Number(port), "127.0.0.1");
    await once(socket, "connect");
    socket.destroy();
    await Promise.all([acp.close(), acp.close()]);
    const stopped = createConnection(Number(port), "127.0.0.1");
    await expect(once(stopped, "connect")).rejects.toMatchObject({
      code: "ECONNREFUSED"
    });
  } finally {
    await acp?.close();
    await rm(cwd, { recursive: true, force: true });
  }
});

it("uses ACP once per catalog and discovers thought levels for each actual model", async () => {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-fake-acp-"));
  try {
    await writeFile(
      join(cwd, "acp"),
      `const readline = require('node:readline');
const cli = [require('node:path').basename(process.argv[1]), ...process.argv.slice(2)];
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
`
    );
    expect(
      await readAntigravityCatalog({
        executable: process.execPath,
        cwd,
        home: cwd,
        tmp: cwd
      })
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
});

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

it("parses Google account emails from ACP log lines and degrades safely on empty, invalid, or missing logs", async () => {
  expect(
    parseAntigravityAccountEmailFromLog(
      [
        "2026-12-04T09:00:00Z INFO applyAuthResult: email=first@example.com, authMethod=oauth, quotaProject=p1",
        "2026-12-04T09:01:00Z INFO OAuth: authenticated successfully as second@example.com"
      ].join("\n")
    )
  ).toBe("second@example.com");

  expect(
    parseAntigravityAccountEmailFromLog(
      [
        "2026-12-04T09:00:00Z INFO applyAuthResult: email=valid@example.com, authMethod=oauth, quotaProject=p1",
        "2026-12-04T09:01:00Z INFO applyAuthResult: email=, authMethod=oauth, quotaProject=",
        "2026-12-04T09:02:00Z INFO OAuth: authenticated successfully as not-an-email"
      ].join("\n")
    )
  ).toBe("valid@example.com");

  expect(
    parseAntigravityAccountEmailFromLog(
      [
        "INFO applyAuthResult: email=, authMethod=oauth, quotaProject=",
        "INFO OAuth: authenticated successfully as invalid-email"
      ].join("\n")
    )
  ).toBeUndefined();

  const home = await mkdtemp(join(await realpath(tmpdir()), "dw-acp-email-"));
  try {
    await expect(readAntigravityAccountEmail(home)).resolves.toBeUndefined();

    const logDir = join(home, "antigravity-acp", "log");
    await mkdir(logDir, { recursive: true });

    const baseTime = 1_700_000_000_000;
    const oldLog = join(logDir, "acp-server-100-111.log");
    const newLogA = join(logDir, "acp-server-200-222.log");
    const newLogB = join(logDir, "acp-server-201-222.log");
    await writeFile(
      oldLog,
      "INFO OAuth: authenticated successfully as older@example.com\n"
    );
    await writeFile(
      newLogA,
      "INFO applyAuthResult: email=, authMethod=oauth\n"
    );
    await writeFile(
      newLogB,
      "INFO applyAuthResult: email=newest@example.com, authMethod=oauth, quotaProject=p2\n"
    );
    await utimes(
      oldLog,
      new Date(baseTime + 10_000),
      new Date(baseTime + 10_000)
    );
    await utimes(
      newLogA,
      new Date(baseTime + 20_000),
      new Date(baseTime + 20_000)
    );
    await utimes(
      newLogB,
      new Date(baseTime + 20_000),
      new Date(baseTime + 20_000)
    );

    // Startup backfill mode: checks only the newest mtime (tie-broken by filename descending), never traversing oldLog.
    await expect(readAntigravityAccountEmail(home)).resolves.toBe(
      "newest@example.com"
    );
    await writeFile(newLogB, "INFO OAuth: authenticated successfully as bad\n");
    await utimes(
      newLogB,
      new Date(baseTime + 20_000),
      new Date(baseTime + 20_000)
    );
    await expect(readAntigravityAccountEmail(home)).resolves.toBeUndefined();

    // PID match prefers the newest file ending in -<pid>.log, and falls back to startedAt when absent.
    await writeFile(
      oldLog,
      "INFO OAuth: authenticated successfully as pid-old@example.com\n"
    );
    const pidNewest = join(logDir, "acp-server-300-111.log");
    await writeFile(
      pidNewest,
      "INFO OAuth: authenticated successfully as pid-new@example.com\n"
    );
    await utimes(
      oldLog,
      new Date(baseTime + 10_000),
      new Date(baseTime + 10_000)
    );
    await utimes(
      pidNewest,
      new Date(baseTime + 30_000),
      new Date(baseTime + 30_000)
    );
    await expect(
      readAntigravityAccountEmail(home, {
        pid: 111,
        startedAt: baseTime + 50_000
      })
    ).resolves.toBe("pid-new@example.com");

    const startedFallback = join(logDir, "acp-server-fallback.log");
    await writeFile(
      startedFallback,
      "INFO applyAuthResult: email=fallback@example.com, authMethod=oauth\n"
    );
    await utimes(
      startedFallback,
      new Date(baseTime + 49_000),
      new Date(baseTime + 49_000)
    );
    await expect(
      readAntigravityAccountEmail(home, {
        pid: 999999,
        startedAt: baseTime + 50_000
      })
    ).resolves.toBe("fallback@example.com");

    // Large log (> 1 MiB): safely reads first 512 KiB without throwing.
    const bigLog = join(logDir, "acp-server-999-888.log");
    await writeFile(
      bigLog,
      `INFO OAuth: authenticated successfully as large@example.com\n${"x".repeat(1100 * 1024)}\n`
    );
    await utimes(
      bigLog,
      new Date(baseTime + 90_000),
      new Date(baseTime + 90_000)
    );
    await expect(readAntigravityAccountEmail(home)).resolves.toBe(
      "large@example.com"
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("attaches Google account email from the spawned ACP server log in verifyAntigravityAccount and readAntigravityCatalog", async () => {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-acp-mail-run-"));
  try {
    await writeFile(
      join(cwd, "acp"),
      `const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const logDir = path.join(process.cwd(), 'antigravity-acp', 'log');
fs.mkdirSync(logDir, { recursive: true });
const configOptions = [
  { id: 'model', type: 'select', currentValue: 'first', options: [{ value: 'first', name: 'First' }] },
  { id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') {
    fs.writeFileSync(
      path.join(logDir, 'acp-server-test-' + process.pid + '.log'),
      '2026-12-04T09:00:00Z INFO OAuth: authenticated successfully as first@example.com\\n' +
      '2026-12-04T09:00:01Z INFO applyAuthResult: email=active@example.com, authMethod=oauth, quotaProject=p1\\n'
    );
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
    return;
  }
  if (method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 's1', configOptions } }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\\n');
});
`
    );
    const input = {
      executable: process.execPath,
      cwd,
      home: cwd,
      tmp: cwd
    };
    await expect(verifyAntigravityAccount(input)).resolves.toEqual({
      state: "verified",
      email: "active@example.com"
    });
    await expect(readAntigravityCatalog(input)).resolves.toEqual({
      state: "ready",
      email: "active@example.com",
      models: [
        {
          id: "first",
          name: "First",
          defaultThoughtLevel: "low",
          thoughtLevels: [{ id: "low", name: "Low" }]
        }
      ]
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

it("classifies extended network diagnostics in JSON-RPC message and data without misclassifying model unavailable", () => {
  expect(
    new AcpRequestError({ code: -32603, message: "context deadline exceeded" })
      .reason
  ).toBe("network");
  expect(
    new AcpRequestError({
      code: -32603,
      message: "lookup api.example: no such host"
    }).reason
  ).toBe("network");
  expect(
    new AcpRequestError({
      code: -32603,
      message: "rpc error: code = Unavailable desc = transport is closing"
    }).reason
  ).toBe("network");
  expect(
    new AcpRequestError({
      code: -32603,
      message: "Internal error",
      data: { details: "ERR_INTERNET_DISCONNECTED" }
    }).reason
  ).toBe("network");
  expect(
    new AcpRequestError({ code: -32602, message: "model unavailable" }).reason
  ).toBe("acp_error");
});

it("never returns a truncated default-only catalog when network or internal probe errors occur", async () => {
  const cwd = await mkdtemp(
    join(await realpath(tmpdir()), "dw-acp-partial-fail-")
  );
  try {
    // 1. stderr reports network failure while probing non-default model returns generic acp_error -> failed("network")
    await writeFile(
      join(cwd, "acp"),
      `const readline = require('node:readline');
const configOptions = [
  { id: 'model', type: 'select', currentValue: 'first', options: [{ value: 'first', name: 'First' }, { value: 'second', name: 'Second' }] },
  { id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
    return;
  }
  if (method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 's1', configOptions } }) + '\\n');
    return;
  }
  if (method === 'session/set_config_option') {
    process.stderr.write('dial tcp: lookup googleapis.com: no such host\\n');
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal error' } }) + '\\n');
    }, 10);
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\\n');
});
`
    );
    const input = { executable: process.execPath, cwd, home: cwd, tmp: cwd };
    await expect(readAntigravityCatalog(input)).resolves.toEqual({
      state: "failed",
      reason: "network"
    });

    // 2. All non-default models fail with generic -32603 internal error (leaving only unprobed default) -> failed("acp_error")
    await writeFile(
      join(cwd, "acp"),
      `const readline = require('node:readline');
const configOptions = [
  { id: 'model', type: 'select', currentValue: 'first', options: [{ value: 'first', name: 'First' }, { value: 'second', name: 'Second' }] },
  { id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
    return;
  }
  if (method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 's1', configOptions } }) + '\\n');
    return;
  }
  if (method === 'session/set_config_option') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal error' } }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\\n');
});
`
    );
    await expect(readAntigravityCatalog(input)).resolves.toEqual({
      state: "failed",
      reason: "acp_error"
    });

    // 3. Healthy multi-model probe where one unsupported model returns -32602 still succeeds with available models
    await writeFile(
      join(cwd, "acp"),
      `const readline = require('node:readline');
const configOptions = (model) => [
  { id: 'model', type: 'select', currentValue: model, options: [{ value: 'first', name: 'First' }, { value: 'second', name: 'Second' }, { value: 'third', name: 'Third' }] },
  { id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
    return;
  }
  if (method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 's1', configOptions: configOptions('first') } }) + '\\n');
    return;
  }
  if (method === 'session/set_config_option') {
    if (params.value === 'third') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'unsupported model' } }) + '\\n');
      return;
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { configOptions: configOptions(params.value) } }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\\n');
});
`
    );
    await expect(readAntigravityCatalog(input)).resolves.toEqual({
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
          defaultThoughtLevel: "low",
          thoughtLevels: [{ id: "low", name: "Low" }]
        }
      ]
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

it("keeps a healthy catalog when stderr only logs proxy or TLS progress", async () => {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), "dw-acp-benign-"));
  try {
    await writeFile(
      join(cwd, "acp"),
      `const readline = require('node:readline');
const configOptions = (model) => [
  { id: 'model', type: 'select', currentValue: model, options: [{ value: 'first', name: 'First' }, { value: 'second', name: 'Second' }] },
  { id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] }
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    process.stderr.write('using proxy http://127.0.0.1:7890 for connection\\n');
    process.stderr.write('TLS handshake complete\\n');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1 } }) + '\\n');
    return;
  }
  if (method === 'session/new') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 's1', configOptions: configOptions('first') } }) + '\\n');
    return;
  }
  if (method === 'session/set_config_option') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { configOptions: configOptions(params.value) } }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: {} }) + '\\n');
});
`
    );
    const input = { executable: process.execPath, cwd, home: cwd, tmp: cwd };
    const result = await readAntigravityCatalog(input);
    expect(result).toMatchObject({ state: "ready" });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

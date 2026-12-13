import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AntigravityAccounts, seedRefreshToken } from "./antigravity-accounts";
import { describe, expect, it, vi } from "vitest";
import {
  classifyAntigravityUsageError,
  parseAntigravityUsageOutput,
  queryAntigravityUsage,
  type AntigravityUsageRunner
} from "./antigravity-usage";

const fetchedAt = "2026-12-04T01:28:53.000Z";

const realCliFixture = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "Usage summary",
  duration_seconds: 0,
  num_turns: 0,
  usage: {
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: 0
  },
  command: {
    name: "usage",
    data: {
      description:
        "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description:
            "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon)",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              description:
                "You have used some of your weekly limit, it will fully refresh in 4 days, 4 hours.",
              window: "weekly",
              remaining_fraction: 0.6520739197731018,
              reset_time: "2026-12-08T06:06:31Z"
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              description:
                "You have used some of your 5-hour limit, it will fully refresh in 4 hours, 43 minutes.",
              window: "5h",
              remaining_fraction: 0.9810312390327454,
              reset_time: "2026-12-04T06:06:54Z"
            }
          ]
        },
        {
          name: "Claude and GPT models",
          description:
            "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              description:
                "You have used some of your weekly limit, it will fully refresh in 6 days, 7 hours.",
              window: "weekly",
              remaining_fraction: 0.685257613658905,
              reset_time: "2026-12-10T08:51:43Z"
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z"
            }
          ]
        }
      ]
    }
  }
});

describe("parseAntigravityUsageOutput", () => {
  it("parses the real agy usage --json output and normalizes epoch-zero reset_time", () => {
    const result = parseAntigravityUsageOutput(realCliFixture, fetchedAt);
    expect(result).toEqual({
      state: "ready",
      fetchedAt,
      description:
        "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description:
            "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon)",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              description:
                "You have used some of your weekly limit, it will fully refresh in 4 days, 4 hours.",
              window: "weekly",
              remainingFraction: 0.6520739197731018,
              resetAt: "2026-12-08T06:06:31.000Z"
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              description:
                "You have used some of your 5-hour limit, it will fully refresh in 4 hours, 43 minutes.",
              window: "5h",
              remainingFraction: 0.9810312390327454,
              resetAt: "2026-12-04T06:06:54.000Z"
            }
          ]
        },
        {
          name: "Claude and GPT models",
          description:
            "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              description:
                "You have used some of your weekly limit, it will fully refresh in 6 days, 7 hours.",
              window: "weekly",
              remainingFraction: 0.685257613658905,
              resetAt: "2026-12-10T08:51:43.000Z"
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remainingFraction: 1
            }
          ]
        }
      ]
    });
  });

  it("clamps out-of-range remaining_fraction and drops invalid reset_time", () => {
    const raw = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Test Group",
              buckets: [
                {
                  id: "high",
                  name: "High",
                  remaining_fraction: 1.4,
                  reset_time: "not-a-date"
                },
                {
                  id: "low",
                  name: "Low",
                  remaining_fraction: -0.25,
                  reset_time: "1969-12-31T23:59:59Z"
                }
              ]
            }
          ]
        }
      }
    });
    expect(parseAntigravityUsageOutput(raw, fetchedAt)).toEqual({
      state: "ready",
      fetchedAt,
      groups: [
        {
          name: "Test Group",
          buckets: [
            { id: "high", name: "High", remainingFraction: 1 },
            { id: "low", name: "Low", remainingFraction: 0 }
          ]
        }
      ]
    });
  });

  it("returns parse_failed on invalid JSON, missing groups, wrong command name, or non-numeric fraction", () => {
    expect(parseAntigravityUsageOutput("not json", fetchedAt)).toEqual({
      state: "failed",
      reason: "parse_failed"
    });
    expect(parseAntigravityUsageOutput("", fetchedAt)).toEqual({
      state: "failed",
      reason: "parse_failed"
    });
    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "SUCCESS",
          command: { name: "usage", data: {} }
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "parse_failed" });
    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "SUCCESS",
          command: { name: "other", data: { groups: [] } }
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "parse_failed" });
    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Broken",
                  buckets: [
                    {
                      id: "b1",
                      name: "Bucket",
                      remaining_fraction: "0.5"
                    }
                  ]
                }
              ]
            }
          }
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "parse_failed" });
  });

  it("classifies non-SUCCESS JSON status responses", () => {
    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "ERROR",
          response: "Please sign in to view account usage."
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "sign_in_required" });

    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "FAILED",
          error: "dial tcp: lookup example.com: ENOTFOUND"
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "network" });

    expect(
      parseAntigravityUsageOutput(
        JSON.stringify({
          status: "ERROR",
          message: "unexpected server error"
        }),
        fetchedAt
      )
    ).toEqual({ state: "failed", reason: "command_failed" });
  });
});

describe("classifyAntigravityUsageError", () => {
  it("maps process, auth, unsupported, network, and generic errors", () => {
    expect(
      classifyAntigravityUsageError(
        Object.assign(new Error("missing"), { code: "ENOENT" })
      )
    ).toBe("not_installed");
    expect(
      classifyAntigravityUsageError(
        Object.assign(new Error("killed"), { killed: true })
      )
    ).toBe("timeout");
    expect(
      classifyAntigravityUsageError(
        Object.assign(new Error("timed out"), { code: "ETIMEDOUT" })
      )
    ).toBe("timeout");
    expect(
      classifyAntigravityUsageError(
        new Error("Command failed"),
        "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in."
      )
    ).toBe("sign_in_required");
    expect(
      classifyAntigravityUsageError(
        new Error("Command failed"),
        'Error: unknown command "usage" for "agy"'
      )
    ).toBe("unsupported");
    expect(
      classifyAntigravityUsageError(
        new Error("Command failed"),
        "Error: flag provided but not defined: -json"
      )
    ).toBe("unsupported");
    expect(
      classifyAntigravityUsageError(
        new Error("Command failed"),
        "Get https://api.example.com: proxy connect tcp: ECONNREFUSED"
      )
    ).toBe("network");
    expect(
      classifyAntigravityUsageError(
        Object.assign(new Error("exit 1"), { code: 1 }),
        "Error: unexpected internal failure"
      )
    ).toBe("command_failed");
  });
});

describe("queryAntigravityUsage", () => {
  it("runs <executable> usage --json with sanitized process env and parses output", async () => {
    const run = vi.fn<AntigravityUsageRunner>(async () => ({
      stdout: realCliFixture,
      stderr: ""
    }));
    const result = await queryAntigravityUsage("/fake/agy", {
      env: {
        PATH: "/usr/bin",
        GOOGLE_API_KEY: "secret",
        AGY_FOO: "bar"
      },
      platform: "darwin",
      tmp: "/tmp/ag-test",
      proxyUrl: "http://127.0.0.1:7890",
      now: () => Date.parse(fetchedAt),
      run
    });

    expect(run).toHaveBeenCalledExactlyOnceWith(
      "/fake/agy",
      ["usage", "--json"],
      expect.objectContaining({
        timeout: 30_000,
        maxBuffer: 512 * 1024,
        windowsHide: true,
        env: expect.objectContaining({
          PATH: "/usr/bin",
          TMPDIR: "/tmp/ag-test",
          AGY_CLI_DISABLE_AUTO_UPDATE: "true",
          HTTPS_PROXY: "http://127.0.0.1:7890",
          HTTP_PROXY: "http://127.0.0.1:7890"
        })
      })
    );
    const passedEnv = run.mock.calls[0]?.[2].env;
    expect(passedEnv).not.toHaveProperty("GOOGLE_API_KEY");
    expect(passedEnv).not.toHaveProperty("AGY_FOO");
    expect(result.state).toBe("ready");
    if (result.state === "ready") {
      expect(result.fetchedAt).toBe(fetchedAt);
      expect(result.groups).toHaveLength(2);
    }
  });

  it("classifies errors from execFile stderr", async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error("Command failed: /fake/agy usage --json"), {
        code: 1,
        stderr:
          "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.",
        stdout: ""
      });
    });

    await expect(queryAntigravityUsage("/fake/agy", { run })).resolves.toEqual({
      state: "failed",
      reason: "sign_in_required"
    });
  });

  it("strips inherited proxy variables and skips injection when useSystemProxy is false", async () => {
    const run = vi.fn<AntigravityUsageRunner>(async () => ({
      stdout: realCliFixture,
      stderr: ""
    }));
    await queryAntigravityUsage("/fake/agy", {
      env: {
        PATH: "/usr/bin",
        HTTP_PROXY: "http://inherited:7890",
        https_proxy: "http://inherited:7890",
        ALL_PROXY: "socks5h://inherited:7891"
      },
      platform: "darwin",
      tmp: "/tmp/ag-test",
      proxyUrl: "http://127.0.0.1:7890",
      useSystemProxy: false,
      now: () => Date.parse(fetchedAt),
      run
    });

    const passedEnv = run.mock.calls[0]?.[2].env;
    expect(passedEnv).not.toHaveProperty("HTTP_PROXY");
    expect(passedEnv).not.toHaveProperty("http_proxy");
    expect(passedEnv).not.toHaveProperty("HTTPS_PROXY");
    expect(passedEnv).not.toHaveProperty("https_proxy");
    expect(passedEnv).not.toHaveProperty("ALL_PROXY");
    expect(passedEnv).not.toHaveProperty("all_proxy");
  });
});

it.each([
  { system: true, email: undefined, source: "keyring" },
  { system: true, email: "previous@example.com", source: "keyring" },
  { system: true, email: "Writer@example.com", source: "file" },
  { system: false, email: "", source: "file" },
  { system: false, email: undefined, source: "none" },
  { system: false, email: "previous@example.com", source: "none" }
])(
  "selects $source for usage with system=$system and ACP email=$email",
  async ({ system, email, source }) => {
    const root = await mkdtemp(join(tmpdir(), "dw-usage-test-"));
    try {
      const store = new AntigravityAccounts(root);
      const profile = system ? store.active : store.stage();
      if (email !== undefined) {
        await seedRefreshToken(profile, "fake-refresh");
        const credential = JSON.parse(await readFile(profile.token, "utf8"));
        await writeFile(
          profile.token,
          JSON.stringify({ ...credential, id_token_email: email })
        );
      }
      const stage = store.stage();
      const run = vi.fn<AntigravityUsageRunner>(async () => ({
        stdout: realCliFixture,
        stderr: ""
      }));
      const result = await queryAntigravityUsage("fake", {
        account: {
          home: profile.home,
          stage,
          system,
          email: "writer@example.com"
        },
        env: { HOME: root },
        run
      });
      if (source === "none") {
        expect(result).toEqual({ state: "failed", reason: "sign_in_required" });
        expect(run).not.toHaveBeenCalled();
      } else {
        expect(result.state).toBe("ready");
        const env = run.mock.calls[0]?.[2].env;
        expect(env?.HOME).toBe(source === "file" ? stage.home : root);
        expect(env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe(
          source === "file" ? "1" : undefined
        );
      }
      await expect(readFile(stage.root)).rejects.toMatchObject({
        code: "ENOENT"
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

it("runs usage with a disposable copy of only the selected credential and cleans up on failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "dw-usage-test-"));
  try {
    const store = new AntigravityAccounts(root);
    const profile = store.stage();
    const stage = store.stage();
    await seedRefreshToken(profile, "fake-refresh");
    let isolatedToken: string | undefined;
    const run = vi.fn<AntigravityUsageRunner>(async (_bin, _args, { env }) => {
      isolatedToken = await readFile(
        join(
          env.HOME!,
          ".gemini",
          "antigravity-cli",
          "antigravity-oauth-token"
        ),
        "utf8"
      );
      throw new Error("network");
    });
    const result = await queryAntigravityUsage("fake", {
      account: { home: profile.home, stage },
      run,
      platform: "win32"
    });
    expect(result).toEqual({ state: "failed", reason: "network" });
    expect(run.mock.calls[0]?.[2].env).toMatchObject({
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      HOME: stage.home,
      USERPROFILE: stage.home
    });
    expect(isolatedToken).toContain("fake-refresh");
    expect(await readFile(profile.token, "utf8")).toBe(isolatedToken);
    await expect(readFile(stage.root)).rejects.toMatchObject({
      code: "ENOENT"
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import { describe, expect, it } from "vitest";
import {
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type UtilityInternalCommandRequestMessage
} from "@deepwrite/contracts";
import {
  AGENT_CORE_LONG_QUERY_COMMANDS,
  AGENT_CORE_MYSTERY_QUERY_COMMANDS,
  authorizeMainInternalCommand,
  type MainInternalCommandActiveRun
} from "./internal-command-authorizer";
import type { UtilityInternalCommandAuthorizationContext } from "./supervisor";

const RUN_ID = "run-long-authorized";
const SESSION_ID = "session-long-authorized";
const BOOK_ID = "longbook_authorized";
const PROMPT_REQUEST_ID = "command-session-prompt";

function queryCommand(
  type: (typeof AGENT_CORE_LONG_QUERY_COMMANDS)[number],
  overrides: {
    runId?: string;
    sessionId?: string;
    resourceId?: string;
    bookId?: string;
  } = {}
): CommandEnvelope {
  const bookId = overrides.bookId ?? BOOK_ID;
  const payload =
    type === "long.getWorkspaceIndex" || type === "long.readAgentsMd"
      ? { bookId }
      : type === "long.readDocument"
        ? {
            bookId,
            fileId: "file_world_rules:content",
            offset: 0,
            maxCharacters: 100
          }
        : {
            bookId,
            query: "规则",
            scope: "worldbuilding" as const,
            limit: 20,
            maxSnippetCharacters: 320
          };
  return CommandEnvelopeSchema.parse(
    createEnvelope(type, payload, {
      id: `query-${type}`,
      context: {
        sessionId: overrides.sessionId ?? SESSION_ID,
        runId: overrides.runId ?? RUN_ID,
        resourceId: overrides.resourceId ?? BOOK_ID
      }
    })
  );
}

function authorizationContext(
  command: CommandEnvelope,
  overrides: Partial<
    Pick<UtilityInternalCommandAuthorizationContext, "source" | "target">
  > & {
    parentRequestId?: string;
  } = {}
): UtilityInternalCommandAuthorizationContext {
  const message: UtilityInternalCommandRequestMessage = {
    kind: "utility.internal.command.request",
    worker: "agent",
    target: overrides.target ?? "core",
    requestId: `bridge-${command.id}`,
    parentRequestId: overrides.parentRequestId ?? PROMPT_REQUEST_ID,
    timeoutMs: 60_000,
    command
  };
  return {
    source: overrides.source ?? "agent",
    target: overrides.target ?? "core",
    message
  };
}

function acceptedRun(
  overrides: Partial<MainInternalCommandActiveRun> = {}
): Map<string, MainInternalCommandActiveRun> {
  return new Map([
    [
      RUN_ID,
      {
        sessionId: SESSION_ID,
        resourceId: BOOK_ID,
        promptRequestId: PROMPT_REQUEST_ID,
        accepted: true,
        ...overrides
      }
    ]
  ]);
}

describe("Main internal command authorizer", () => {
  it("binds site model routing to the accepted prompt, work, public model, session and account", () => {
    const siteAgent = {
      workId: BOOK_ID,
      publicModelId: "site-writer",
      scope: { credentialGeneration: "gen", tenantId: "fixture" }
    };
    const runs = acceptedRun({ siteAgent });
    const authorize = (
      changes: object = {},
      parentRequestId = PROMPT_REQUEST_ID
    ) =>
      authorizeMainInternalCommand(
        authorizationContext(
          CommandEnvelopeSchema.parse(
            createEnvelope(
              "officialAgent.issueSiteModelSession",
              {
                ...siteAgent,
                dwSessionId: SESSION_ID,
                excludeHostIds: ["a"],
                ...changes
              },
              { id: "issue", context: { runId: RUN_ID } }
            )
          ),
          { parentRequestId }
        ),
        runs
      );
    expect(authorize()).toEqual({ authorized: true });
    for (const change of [
      { workId: "short:other" },
      { dwSessionId: "other" },
      { publicModelId: "other" },
      { scope: { ...siteAgent.scope, credentialGeneration: "other" } }
    ])
      expect(authorize(change)).toMatchObject({ authorized: false });
    expect(authorize({}, "other")).toMatchObject({ authorized: false });
  });
  it("allows fresh proxy resolution only over the Agent-to-Main internal bridge", () => {
    const command = CommandEnvelopeSchema.parse(
      createEnvelope(
        "agent.official_agent_resolve_proxy",
        {
          wsUrl: "wss://node.example.test/ws"
        },
        { id: "proxy-query" }
      )
    );
    expect(
      authorizeMainInternalCommand(authorizationContext(command), new Map())
    ).toEqual({ authorized: true });
    expect(
      authorizeMainInternalCommand(
        authorizationContext(command, { source: "core" }),
        new Map()
      )
    ).toMatchObject({ authorized: false });
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "agent.official_agent_resolve_proxy",
          {
            wsUrl: "file:///private"
          },
          { id: "invalid-proxy-query" }
        )
      ).success
    ).toBe(false);
  });

  it.each(["short", "script"] as const)(
    "binds %s writing reads to the accepted prompt, session and work",
    (bookType) => {
      const scope = { bookType, bookId: BOOK_ID };
      const command = CommandEnvelopeSchema.parse(
        createEnvelope(
          "catalog.readWritingWorkspace",
          { ...scope, query: { mode: "index" } },
          {
            id: "writing-read",
            context: {
              runId: RUN_ID,
              sessionId: SESSION_ID,
              resourceId: BOOK_ID
            }
          }
        )
      );
      const authorized = acceptedRun({ writingScope: scope });
      expect(
        authorizeMainInternalCommand(authorizationContext(command), authorized)
      ).toBe(true);
      for (const runs of [
        acceptedRun(),
        acceptedRun({ accepted: false, writingScope: scope }),
        acceptedRun({ writingScope: { ...scope, bookId: "other" } }),
        acceptedRun({ sessionId: "other", writingScope: scope }),
        acceptedRun({
          writingScope: {
            ...scope,
            bookType: bookType === "short" ? "script" : "short"
          }
        })
      ]) {
        expect(
          authorizeMainInternalCommand(authorizationContext(command), runs)
        ).toMatchObject({ authorized: false });
      }
      expect(
        authorizeMainInternalCommand(
          authorizationContext(command, { parentRequestId: "different" }),
          authorized
        )
      ).toMatchObject({ authorized: false });
    }
  );

  it("allows only the long queries for the exact accepted run binding", () => {
    expect(AGENT_CORE_LONG_QUERY_COMMANDS).toEqual([
      "long.getWorkspaceIndex",
      "long.readDocument",
      "long.readAgentsMd",
      "long.search"
    ]);
    for (const type of AGENT_CORE_LONG_QUERY_COMMANDS) {
      expect(
        authorizeMainInternalCommand(
          authorizationContext(queryCommand(type)),
          acceptedRun()
        )
      ).toBe(true);
    }
    expect(
      authorizeMainInternalCommand(
        authorizationContext(
          queryCommand("long.readAgentsMd", { bookId: "longbook_other" })
        ),
        acceptedRun()
      )
    ).toMatchObject({
      authorized: false,
      code: "main.book_mismatch"
    });
  });

  it.each([
    {
      name: "unknown run",
      command: queryCommand("long.getWorkspaceIndex", {
        runId: "run-other"
      }),
      runs: acceptedRun(),
      code: "main.run_not_accepted"
    },
    {
      name: "unaccepted run",
      command: queryCommand("long.getWorkspaceIndex"),
      runs: acceptedRun({ accepted: false }),
      code: "main.run_not_accepted"
    },
    {
      name: "non-long run",
      command: queryCommand("long.getWorkspaceIndex"),
      runs: new Map([
        [
          RUN_ID,
          {
            sessionId: SESSION_ID,
            promptRequestId: PROMPT_REQUEST_ID,
            accepted: true
          }
        ]
      ]),
      code: "main.run_not_long_form"
    },
    {
      name: "session mismatch",
      command: queryCommand("long.getWorkspaceIndex", {
        sessionId: "session-other"
      }),
      runs: acceptedRun(),
      code: "main.session_mismatch"
    },
    {
      name: "resource mismatch",
      command: queryCommand("long.getWorkspaceIndex", {
        resourceId: "longbook_other"
      }),
      runs: acceptedRun(),
      code: "main.resource_mismatch"
    },
    {
      name: "payload book mismatch",
      command: queryCommand("long.getWorkspaceIndex", {
        bookId: "longbook_other"
      }),
      runs: acceptedRun(),
      code: "main.book_mismatch"
    }
  ])("rejects $name", ({ command, runs, code }) => {
    expect(
      authorizeMainInternalCommand(authorizationContext(command), runs)
    ).toMatchObject({
      authorized: false,
      code
    });
  });

  it("rejects commands detached from the accepted prompt request", () => {
    expect(
      authorizeMainInternalCommand(
        authorizationContext(queryCommand("long.search"), {
          parentRequestId: "command-other-prompt"
        }),
        acceptedRun()
      )
    ).toMatchObject({
      authorized: false,
      code: "main.parent_request_mismatch"
    });
  });

  it("rejects non-Agent routes and long mutation commands defensively", () => {
    expect(
      authorizeMainInternalCommand(
        authorizationContext(queryCommand("long.search"), {
          source: "core"
        }),
        acceptedRun()
      )
    ).toMatchObject({
      authorized: false,
      code: "main.invalid_bridge_route"
    });

    const write = CommandEnvelopeSchema.parse(
      createEnvelope(
        "long.writeDocument",
        {
          bookId: BOOK_ID,
          fileId: "file_world_rules:content",
          content: "不得直写"
        },
        {
          id: "long-write-forbidden",
          context: {
            sessionId: SESSION_ID,
            runId: RUN_ID,
            resourceId: BOOK_ID
          }
        }
      )
    );
    expect(
      authorizeMainInternalCommand(authorizationContext(write), acceptedRun())
    ).toMatchObject({
      authorized: false,
      code: "main.command_not_long_query"
    });
  });
});

describe("domain library agent read authorization", () => {
  const command = CommandEnvelopeSchema.parse(
    createEnvelope(
      "catalog.readLibraryAgentLibrary",
      {
        domain: "material",
        libraryId: "other-library"
      },
      { id: "domain-query", context: { sessionId: SESSION_ID, runId: RUN_ID } }
    )
  );
  it("accepts only the accepted matching domain, session and parent prompt", () => {
    const runs = acceptedRun({ libraryAgentScope: { domain: "material" } });
    expect(
      authorizeMainInternalCommand(authorizationContext(command), runs)
    ).toBe(true);
    for (const overrides of [
      { accepted: false },
      { libraryAgentScope: { domain: "skill" as const } },
      { sessionId: "other" },
      {}
    ]) {
      expect(
        authorizeMainInternalCommand(
          authorizationContext(command),
          acceptedRun(overrides)
        )
      ).toMatchObject({ authorized: false });
    }
    expect(
      authorizeMainInternalCommand(
        authorizationContext(command, { parentRequestId: "other" }),
        runs
      )
    ).toMatchObject({ authorized: false });
  });
});

describe("library structure preview authorization", () => {
  const preview = () =>
    CommandEnvelopeSchema.parse(
      createEnvelope(
        "catalog.previewLibraryStructure",
        {
          domain: "material",
          requestId: "organize",
          operations: [
            { action: "rename-library", id: "library", title: "新名称" }
          ]
        },
        {
          id: "preview-test",
          context: { runId: RUN_ID, sessionId: SESSION_ID }
        }
      )
    );
  it("permits previews only for the accepted domain and prompt", () => {
    expect(
      authorizeMainInternalCommand(
        authorizationContext(preview()),
        acceptedRun({ libraryAgentScope: { domain: "material" } })
      )
    ).toBe(true);
    for (const runs of [
      acceptedRun(),
      acceptedRun({ libraryAgentScope: { domain: "skill" } }),
      acceptedRun({
        libraryAgentScope: { domain: "material" },
        accepted: false
      })
    ]) {
      expect(
        authorizeMainInternalCommand(authorizationContext(preview()), runs)
      ).toMatchObject({ authorized: false });
    }
    expect(
      authorizeMainInternalCommand(
        authorizationContext(preview(), { parentRequestId: "other" }),
        acceptedRun({ libraryAgentScope: { domain: "material" } })
      )
    ).toMatchObject({ authorized: false });
  });
  it("never permits the agent bridge to apply a plan", () => {
    const command = preview();
    const apply = CommandEnvelopeSchema.parse({
      ...command,
      type: "catalog.applyLibraryStructure",
      payload: {
        ...command.payload,
        baseVersion: "a".repeat(64),
        summary: "改名"
      }
    });
    expect(
      authorizeMainInternalCommand(
        authorizationContext(apply),
        acceptedRun({ libraryAgentScope: { domain: "material" } })
      )
    ).toMatchObject({ authorized: false });
  });
});

describe("mystery workspace query authorization", () => {
  const MYSTERY_BOOK_ID = "mys_authorized";
  const mysteryCommand = (
    type: (typeof AGENT_CORE_MYSTERY_QUERY_COMMANDS)[number],
    bookId = MYSTERY_BOOK_ID
  ) =>
    CommandEnvelopeSchema.parse(
      createEnvelope(
        type,
        type === "mystery.getWorkspaceIndex"
          ? { bookId }
          : type === "mystery.readDocument"
            ? { bookId, target: { kind: "agents_md" as const } }
            : type === "mystery.search"
              ? { bookId, query: "线索" }
              : {
                  bookId,
                  batch: {
                    operations: [],
                    documentWrites: []
                  }
                },
        {
          id: `mystery-${type}`,
          context: {
            runId: RUN_ID,
            sessionId: SESSION_ID,
            resourceId: bookId
          }
        }
      )
    );

  it("permits read and preview commands only for the accepted mystery work", () => {
    const runs = acceptedRun({ mysteryResourceId: MYSTERY_BOOK_ID });
    for (const type of AGENT_CORE_MYSTERY_QUERY_COMMANDS) {
      expect(
        authorizeMainInternalCommand(
          authorizationContext(mysteryCommand(type)),
          runs
        )
      ).toBe(true);
    }

    expect(
      authorizeMainInternalCommand(
        authorizationContext(
          mysteryCommand("mystery.getWorkspaceIndex", "mys_other")
        ),
        runs
      )
    ).toMatchObject({ authorized: false, code: "main.resource_mismatch" });

    expect(
      authorizeMainInternalCommand(
        authorizationContext(mysteryCommand("mystery.getWorkspaceIndex")),
        acceptedRun()
      )
    ).toMatchObject({ authorized: false, code: "main.run_not_mystery" });
  });

  it("rejects mystery direct writes from the agent bridge", () => {
    const write = CommandEnvelopeSchema.parse(
      createEnvelope(
        "mystery.writeDocument",
        {
          bookId: MYSTERY_BOOK_ID,
          target: { kind: "agents_md" as const },
          content: "blocked"
        },
        {
          id: "mystery-write-blocked",
          context: {
            runId: RUN_ID,
            sessionId: SESSION_ID,
            resourceId: MYSTERY_BOOK_ID
          }
        }
      )
    );
    expect(
      authorizeMainInternalCommand(
        authorizationContext(write),
        acceptedRun({ mysteryResourceId: MYSTERY_BOOK_ID })
      )
    ).toMatchObject({ authorized: false });
  });
});

describe("manual revision internal authorization", () => {
  function revisionCommand(
    workspace: string,
    method: string,
    context = {},
    bookId = BOOK_ID
  ) {
    const extra =
      method === "read"
        ? { recordId: "mr_test" }
        : method === "writeExperience"
          ? { content: "change" }
          : {};
    return CommandEnvelopeSchema.parse(
      createEnvelope(
        "manualRevisions." + method,
        { workspace, bookId, ...extra },
        {
          id: "read-revisions",
          context: {
            sessionId: SESSION_ID,
            runId: RUN_ID,
            resourceId: BOOK_ID,
            ...context
          }
        }
      )
    );
  }

  it.each(["list", "read", "readExperience"])(
    "limits %s to the accepted creation book",
    (method) => {
      for (const workspace of [
        "short",
        "script",
        "wemedia",
        "academic",
        "long",
        "mystery"
      ] as const) {
        const run: MainInternalCommandActiveRun = {
          sessionId: SESSION_ID,
          accepted: true,
          promptRequestId: PROMPT_REQUEST_ID,
          ...(workspace === "long"
            ? { resourceId: BOOK_ID }
            : workspace === "mystery"
              ? { mysteryResourceId: BOOK_ID }
              : { writingScope: { bookType: workspace, bookId: BOOK_ID } })
        };
        const runs = new Map([[RUN_ID, run]]);
        const command = revisionCommand(workspace, method);
        expect(
          authorizeMainInternalCommand(authorizationContext(command), runs)
        ).toBe(true);
        for (const bad of [
          revisionCommand(workspace, method, {}, "other"),
          revisionCommand(workspace === "short" ? "script" : "short", method),
          revisionCommand(workspace, method, { sessionId: "other" }),
          revisionCommand(workspace, method, { runId: "unknown" }),
          revisionCommand(workspace, method, { resourceId: "other" }),
          revisionCommand(workspace, "writeExperience")
        ]) {
          expect(
            authorizeMainInternalCommand(authorizationContext(bad), runs)
          ).toMatchObject({ authorized: false });
        }
        expect(
          authorizeMainInternalCommand(
            authorizationContext(command, { parentRequestId: "other" }),
            runs
          )
        ).toMatchObject({ authorized: false });
        run.accepted = false;
        expect(
          authorizeMainInternalCommand(authorizationContext(command), runs)
        ).toMatchObject({ authorized: false });
      }
    }
  );
});

it("binds graph reads and writes to the accepted book and automatic approval", () => {
  const context = (type: string, projectId = BOOK_ID) =>
    authorizationContext(
      CommandEnvelopeSchema.parse(
        createEnvelope(
          type,
          {
            book: { projectType: "long", projectId },
            ...(type === "workGraphs.create"
              ? { title: "Cast", kind: "character_relation" }
              : type === "workGraphs.changedSources"
                ? { graphId: "graph_1" }
                : {})
          },
          {
            id: "graph",
            context: {
              runId: RUN_ID,
              sessionId: SESSION_ID,
              resourceId: projectId
            }
          }
        )
      )
    );
  expect(
    authorizeMainInternalCommand(context("workGraphs.list"), acceptedRun({}))
  ).toBe(true);
  expect(
    authorizeMainInternalCommand(
      context("workGraphs.changedSources"),
      acceptedRun({})
    )
  ).toBe(true);
  expect(
    authorizeMainInternalCommand(
      context("workGraphs.list", "other"),
      acceptedRun({})
    )
  ).toMatchObject({ authorized: false });
  expect(
    authorizeMainInternalCommand(context("workGraphs.create"), acceptedRun({}))
  ).toMatchObject({ authorized: false });
  expect(
    authorizeMainInternalCommand(
      context("workGraphs.create"),
      acceptedRun({ graphAutoApprove: true })
    )
  ).toBe(true);
});

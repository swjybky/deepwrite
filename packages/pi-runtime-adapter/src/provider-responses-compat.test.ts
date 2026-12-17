import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import type { Context, Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import {
  documentExecutor,
  fixtureIndex,
  longTools,
  toolByName
} from "./long-agent-tools.test-support";
import { prepareOpenAIToolStrictness } from "./provider-responses-compat";
import { buildProviderRuntime } from "./provider-runtime";

const config: AgentProviderRuntimeConfig = {
  id: "responses-compat",
  label: "Responses test model",
  provider: "openai",
  modelId: "gpt-6.2-sol",
  api: "openai-responses",
  baseUrl: "https://responses.example.test/v1",
  apiKey: "invalid-test-key",
  reasoning: true,
  defaultThinkingLevel: "max",
  thinkingLevelOptions: ["low", "high", "max"],
  temperatureOptions: [0.1, 0.7, 1]
};

const gateway = {
  ...config,
  provider: "custom",
  modelId: "private-gateway-model"
};

const chat: AgentProviderRuntimeConfig = {
  ...gateway,
  api: "openai-completions",
  supportsDeveloperRole: false
};

const tool: Tool = {
  name: "lookup",
  description: "Look up an item by id.",
  parameters: Type.Object({
    id: Type.String(),
    note: Type.Optional(Type.String())
  })
};
const userMessage = {
  role: "user",
  content: "Look it up.",
  timestamp: 1
} as const;

async function capture(
  modelConfig: AgentProviderRuntimeConfig,
  context: Context
): Promise<Record<string, unknown>> {
  const { model, streamFn } = buildProviderRuntime(
    modelConfig,
    undefined,
    "max"
  );
  let payload: Record<string, unknown> | undefined;
  await (
    await streamFn(model, context, {
      reasoning: "xhigh",
      onPayload(value) {
        payload = value as Record<string, unknown>;
        throw new Error("Captured payload before transport");
      }
    })
  ).result();
  expect(payload).toBeDefined();
  return payload!;
}

describe("Responses payload compatibility", () => {
  it("keeps initial GPT-6.2 tools and selected effort at the top level", async () => {
    const payload = await capture(config, {
      messages: [userMessage],
      tools: [tool]
    });
    expect(payload).toMatchObject({
      tools: [
        { name: "lookup", strict: false, parameters: { required: ["id"] } }
      ],
      reasoning: { effort: "max" }
    });
    expect(payload.input).not.toContainEqual(
      expect.objectContaining({ type: "additional_tools" })
    );
    expect(payload.input).not.toContainEqual(
      expect.objectContaining({ type: "configuration_update" })
    );
  });

  it("keeps native tool changes available when the transcript has later declarations", async () => {
    const payload = await capture(config, {
      tools: [tool],
      messages: [
        userMessage,
        {
          role: "system",
          content: "A new tool is available.",
          timestamp: 2,
          toolsAdded: [{ ...tool, name: "later_lookup" }]
        }
      ]
    });
    expect(payload.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "additional_tools",
          tools: [expect.objectContaining({ name: "lookup", strict: false })]
        }),
        expect.objectContaining({
          type: "additional_tools",
          tools: [
            expect.objectContaining({ name: "later_lookup", strict: false })
          ]
        })
      ])
    );
    expect(payload.reasoning).toMatchObject({ effort: "max" });
  });

  it("keeps explicitly strict sampling alongside optional nullable edit fields", async () => {
    const edit = toolByName(
      longTools({ executor: documentExecutor(fixtureIndex()) }),
      "edit"
    );
    const required: Tool = {
      ...tool,
      parameters: Type.Object(
        { id: Type.String() },
        { additionalProperties: false }
      ),
      constrainedSampling: { type: "json_schema", strict: "prefer" }
    };
    const payload = await capture(config, {
      tools: [required, edit],
      messages: [userMessage]
    });
    expect(payload.tools).toMatchObject([
      { name: "lookup", strict: true },
      {
        name: "edit",
        strict: false,
        parameters: {
          required: ["id"],
          properties: {
            meta: {
              properties: {
                primary_arc_id: {
                  anyOf: expect.arrayContaining([{ type: "null" }])
                }
              }
            }
          }
        }
      }
    ]);
  });

  it.each(["private-gateway-model", "gpt-6.2-sol", "gpt-5.6-sol"])(
    "preserves optional long read arguments on custom %s routes",
    async (modelId) => {
      const read = toolByName(
        longTools({ executor: documentExecutor(fixtureIndex()) }),
        "read"
      );
      const original = structuredClone(read.parameters);
      const payload = await capture(
        { ...gateway, modelId },
        { messages: [userMessage], tools: [read] }
      );
      expect(payload.tools).toMatchObject([
        {
          name: "read",
          strict: false,
          parameters: {
            required: ["id"],
            properties: { range: { enum: ["full", "head", "tail"] } }
          }
        }
      ]);
      expect(read.parameters).toEqual(original);
    }
  );

  it("keeps explicitly strict tools and handles later optional declarations", () => {
    const required = Type.Object({ id: Type.String() });
    const nested = Type.Object({ tasks: Type.Array(tool.parameters) });
    const payload = {
      tools: [
        { type: "function", parameters: required, strict: true },
        { type: "function", parameters: required },
        { type: "custom", parameters: nested }
      ],
      input: [
        {
          type: "additional_tools",
          tools: [{ type: "function", parameters: nested }]
        },
        {
          type: "tool_search_output",
          tools: [{ type: "function", parameters: tool.parameters }]
        }
      ]
    };
    expect(prepareOpenAIToolStrictness(payload)).toBe(true);
    expect(payload.tools[0]?.strict).toBe(true);
    expect(payload.tools[1]).not.toHaveProperty("strict");
    expect(payload.tools[2]).not.toHaveProperty("strict");
    for (const item of payload.input)
      expect(item.tools[0]).toHaveProperty("strict", false);
  });
});

function streamResponse(...events: object[]) {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    {
      headers: { "content-type": "text/event-stream" }
    }
  );
}

function reject(message: string, status = 400) {
  return Response.json({ error: { message } }, { status });
}

const strictError = "Unknown parameter: 'tools[0].strict'";

function transport(
  respond: (attempt: number) => Response,
  modelConfig = gateway
) {
  const { model, streamFn } = buildProviderRuntime(modelConfig);
  const sent: {
    tools?: { strict?: boolean; parameters: unknown }[];
    input: { role: string }[];
  }[] = [];
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return respond(sent.length);
  };
  const run = async (tools: Tool[] = [tool], signal?: AbortSignal) => {
    const stream = await streamFn(
      model,
      {
        systemPrompt: "Be brief.",
        tools,
        messages: [userMessage]
      },
      { fetch, maxRetries: 0, ...(signal ? { signal } : {}) }
    );
    return stream.result();
  };
  return { model, sent, run };
}

describe("Chat Completions tool compatibility", () => {
  it.each([
    ["deepwrite-site", "gpt-6.3-astra"],
    ["deepwrite-site", "other"],
    ["custom", "private-gateway-model"],
    ["custom", "gpt-6.3-astra"],
    ["ollama", "local-model"],
    ["deepwrite-site", "gemini-3.1-pro-low"]
  ])(
    "keeps long read and edit fields optional on %s / %s",
    async (provider, modelId) => {
      const tools = longTools({ executor: documentExecutor(fixtureIndex()) });
      const context = {
        messages: [userMessage],
        tools: [toolByName(tools, "read"), toolByName(tools, "edit")]
      };
      const payload = await capture({ ...chat, provider, modelId }, context);
      expect(payload.tools).toMatchObject([
        {
          function: {
            name: "read",
            strict: false,
            parameters: {
              required: ["id"],
              properties: { range: { enum: ["full", "head", "tail"] } }
            }
          }
        },
        {
          function: {
            name: "edit",
            strict: false,
            parameters: { required: ["id"] }
          }
        }
      ]);
    }
  );

  it.each([
    ["deepseek", "deepseek-v4-flash"],
    ["deepwrite-site", "deepseek-v4.1-flash"],
    ["volcengine", "doubao-seed-test"]
  ])("omits the flag when %s / %s disables it", async (provider, modelId) => {
    const payload = await capture(
      { ...chat, provider, modelId },
      {
        messages: [userMessage],
        tools: [tool]
      }
    );
    expect(payload.tools).toMatchObject([
      { function: { name: tool.name, parameters: tool.parameters } }
    ]);
    expect(payload.tools).not.toHaveProperty("0.function.strict");
  });

  it("visits system tool additions without rewriting calls or explicit strict choices", () => {
    const added = { type: "function", function: { ...tool } };
    const strict = { type: "function", function: { ...tool, strict: true } };
    const call = {
      type: "function",
      function: { name: tool.name, arguments: "{}" }
    };
    const payload = {
      messages: [
        { role: "system", tools: [added, strict] },
        { role: "assistant", tool_calls: [call] }
      ]
    };
    expect(prepareOpenAIToolStrictness(payload)).toBe(true);
    expect(added.function).toHaveProperty("strict", false);
    expect(strict.function.strict).toBe(true);
    expect(call.function).not.toHaveProperty("strict");
  });

  it("drops a rejected nested strict flag once without changing local validation", async () => {
    const { sent, run } = transport(
      (attempt) =>
        attempt === 1
          ? reject("Unknown parameter: 'tools[0].function.strict'")
          : streamResponse({
              choices: [
                {
                  index: 0,
                  delta: { role: "assistant", content: "OK" },
                  finish_reason: "stop"
                }
              ]
            }),
      chat
    );
    expect((await run()).stopReason).toBe("stop");
    expect((await run()).stopReason).toBe("stop");
    expect(sent).toHaveLength(3);
    expect(sent[0]).toHaveProperty("tools.0.function.strict", false);
    for (const retry of sent.slice(1)) {
      expect(retry).not.toHaveProperty("tools.0.function.strict");
      expect(retry).toHaveProperty(
        "tools.0.function.parameters",
        tool.parameters
      );
    }
  });

  it("retries an unsupported system tool flag only once", async () => {
    const { sent, run } = transport(
      () =>
        reject("Unknown parameter: messages[1].tools[0].function.strict", 422),
      chat
    );
    expect((await run()).stopReason).toBe("error");
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toHaveProperty("tools.0.function.strict");
  });

  it("does not retry a Chat Completions request after output starts", async () => {
    const { sent, run } = transport(
      () =>
        streamResponse(
          {
            choices: [
              { index: 0, delta: { role: "assistant", content: "Part" } }
            ]
          },
          { error: { message: "Unknown parameter: tools[0].function.strict" } }
        ),
      chat
    );
    const result = await run();
    expect(result.stopReason).toBe("error");
    expect(result.content).toMatchObject([{ type: "text", text: "Part" }]);
    expect(sent).toHaveLength(1);
  });
});

describe("Responses strict flag fallback", () => {
  const success = () =>
    streamResponse({
      type: "response.completed",
      response: { id: "resp_1", status: "completed", output: [] }
    });
  it.each([true, false])(
    "retries once independently of developer role support (%s) and remembers only this runtime",
    async (supportsDeveloperRole) => {
      const { sent, run } = transport(
        (i) => (i === 1 ? reject(strictError) : success()),
        { ...gateway, supportsDeveloperRole }
      );
      expect((await run()).stopReason).toBe("stop");
      expect((await run()).stopReason).toBe("stop");
      expect(sent.map((p) => p.tools?.[0]?.strict)).toEqual([
        false,
        undefined,
        undefined
      ]);
      expect(sent[1]?.tools?.[0]?.parameters).toEqual(tool.parameters);
      const fresh = await capture(gateway, {
        messages: [userMessage],
        tools: [tool]
      });
      expect(fresh.tools).toMatchObject([{ strict: false }]);
    }
  );

  it("does not retry a repeated rejection", async () => {
    const { sent, run } = transport(() =>
      reject("tools.0.strict is not supported", 422)
    );
    expect((await run()).stopReason).toBe("error");
    expect(sent).toHaveLength(2);
    expect(sent[1]?.tools?.[0]).not.toHaveProperty("strict");
  });

  it("keeps the role fallback independent in the same request", async () => {
    const { sent, run } = transport((i) =>
      i === 1
        ? reject("Unsupported role: developer")
        : i === 2
          ? reject(strictError)
          : success()
    );
    expect((await run()).stopReason).toBe("stop");
    expect(sent.map((p) => p.input[0]?.role)).toEqual([
      "developer",
      "system",
      "system"
    ]);
    expect(sent.map((p) => p.tools?.[0]?.strict)).toEqual([
      false,
      false,
      undefined
    ]);
  });

  it("respects an explicit capability opt-out and never retries an absent flag", async () => {
    const { sent, run, model } = transport(() => reject(strictError));
    model.compat = { ...model.compat, supportsStrictMode: false };
    expect((await run()).stopReason).toBe("error");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.tools?.[0]).not.toHaveProperty("strict");
    const noTools = transport(() => reject(strictError));
    await noTools.run([]);
    expect(noTools.sent).toHaveLength(1);
  });

  it.each([
    ["Invalid schema: strict mode requires all properties", 400],
    ["Unknown parameter: tools[0].parameters.properties.strict", 400],
    ["Unknown parameter: temperature", 400],
    [strictError, 429]
  ] as const)("does not downgrade on %s (%d)", async (message, status) => {
    const { sent, run } = transport(() => reject(message, status));
    expect((await run()).stopReason).toBe("error");
    expect(sent).toHaveLength(1);
  });

  it("does not replay a partial stream", async () => {
    const { sent, run } = transport(() =>
      streamResponse(
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { type: "message", id: "msg_1", role: "assistant", content: [] }
        },
        { type: "response.output_text.delta", output_index: 0, delta: "Part" },
        { type: "error", code: "unsupported_parameter", message: strictError }
      )
    );
    const result = await run();
    expect(result.stopReason).toBe("error");
    expect(result.content).toMatchObject([{ type: "text", text: "Part" }]);
    expect(sent).toHaveLength(1);
  });

  it("does not retry after cancellation", async () => {
    const controller = new AbortController();
    const { sent, run } = transport(() => {
      controller.abort();
      return reject(strictError);
    });
    expect((await run([tool], controller.signal)).stopReason).toBe("aborted");
    expect(sent).toHaveLength(1);
  });
});

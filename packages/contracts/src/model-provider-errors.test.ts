import { expect, it } from "vitest";
import {
  getModelContentBlockReason,
  isGatewayTimeout504Error,
  isGatewayTimeout524Error,
  isModelQuotaExhausted,
  isUnsupportedDeveloperRoleError,
  parseModelRequestTimeout
} from "./model-provider-errors";

it.each([
  ["Provider stopped with: PROHIBITED_CONTENT", "PROHIBITED_CONTENT"],
  ["503 Provider returned error: PROHIBITED_CONTENT", "PROHIBITED_CONTENT"],
  ['502 {"finishReason":"SAFETY"}', "SAFETY"],
  ["Provider stopped with: BLOCKLIST", "BLOCKLIST"],
  ["Provider stopped with: RECITATION", "RECITATION"],
  ["Provider finish_reason: content_filter", "CONTENT_FILTER"],
  ["Output data may contain inappropriate content.", "OUTPUT_CONTENT_FILTER"],
  [
    {
      error: { message: "400 Output data may contain inappropriate content." }
    },
    "OUTPUT_CONTENT_FILTER"
  ],
  [{ rawStopReason: "SPII", errorMessage: "503 upstream error" }, "SPII"],
  [{ error: { code: "prohibited_content" } }, "PROHIBITED_CONTENT"],
  [new Error("请求失败", { cause: { blockReason: "SAFETY" } }), "SAFETY"]
])("识别内容限制并保留服务端原因：%j", (cause, reason) => {
  expect(getModelContentBlockReason(cause)).toBe(reason);
});

it.each([
  "503 Service Unavailable",
  "Safety settings are not supported",
  "Unable to load blocklist configuration",
  "Unable to load inappropriate content settings",
  {
    content: [
      { type: "text", text: "Output data may contain inappropriate content." }
    ]
  },
  "PROHIBITED_CONTENT_EXTRA",
  "Provider stopped with: OTHER",
  "maximum context length exceeded",
  { content: [{ type: "text", text: "PROHIBITED_CONTENT" }] },
  undefined
])("普通故障与正文中的词语不属于内容拦截：%j", (cause) => {
  expect(getModelContentBlockReason(cause)).toBeUndefined();
});

it("内容限制识别可处理循环包装错误", () => {
  const cause: { cause?: unknown } = {};
  cause.cause = cause;
  expect(getModelContentBlockReason(cause)).toBeUndefined();
});

it.each([
  "429 insufficient_quota",
  "You exceeded your current quota, please check your plan and billing details.",
  "Your credit balance is too low to access this model.",
  "403 该令牌额度已用尽",
  "用户余额不足，请充值后重试。",
  "Monthly usage limit reached",
  { code: "insufficient_quota", message: "请求失败" },
  new Error("请求失败", { cause: { code: "billing_hard_limit_reached" } })
])("识别需要用户处理的模型额度耗尽：%j", (cause) => {
  expect(isModelQuotaExhausted(cause)).toBe(true);
});

it.each([
  "429 Too Many Requests",
  "Rate limit reached for tokens per minute",
  "Quota exceeded for requests per minute",
  "503 Service Unavailable",
  "context window exceeded",
  "模型响应超时",
  undefined
])("临时限速、上下文和网络失败不属于额度耗尽：%j", (cause) => {
  expect(isModelQuotaExhausted(cause)).toBe(false);
});

it("包装错误里的循环引用不会导致递归卡住", () => {
  const cause: { cause?: unknown } = {};
  cause.cause = cause;
  expect(isModelQuotaExhausted(cause)).toBe(false);
});

it.each([
  "400 Invalid role: 'developer'",
  "400 Unsupported role 'developer'",
  "Role 'developer' is not supported by this model",
  "messages[0].role: Input should be 'system', 'user', 'assistant' or 'tool'",
  "'developer' is not one of ['system', 'assistant', 'user', 'tool']",
  "当前模型不支持 developer 角色",
  { error: { message: "messages.0.role: 'developer' is not allowed" } },
  new Error("请求失败", {
    cause: {
      details: {
        errorMessage: "Invalid value: role developer is not supported"
      }
    }
  })
])("识别接口不支持 developer 角色的报错：%j", (cause) => {
  expect(isUnsupportedDeveloperRoleError(cause)).toBe(true);
});

it.each([
  "503 Service Unavailable",
  "Please contact the developer for API access.",
  "Developer documentation is available at example.test",
  "400 Invalid role: 'function'",
  undefined
])("普通故障或包含 developer 的无关文案不误判：%j", (cause) => {
  expect(isUnsupportedDeveloperRoleError(cause)).toBe(false);
});

it("不支持 developer 角色识别可处理循环引用", () => {
  const cause: { cause?: unknown } = {};
  cause.cause = cause;
  expect(isUnsupportedDeveloperRoleError(cause)).toBe(false);
});

it.each([
  "524: A timeout occurred",
  "<!DOCTYPE html><html><head><title>relay.example.com | 524: A timeout occurred</title></head><body>100%</body></html>",
  "Model request failed (HTTP 524)",
  "OpenAI completions request failed (524)",
  "Error code 524",
  "HTTP 524",
  { status: 524, message: "timeout" },
  new Error("gateway failed", { cause: { statusCode: 524 } })
])("识别中转网关 HTTP 524 超时：%j", (cause) => {
  expect(isGatewayTimeout524Error(cause)).toBe(true);
});

it.each([
  "contextWindow: 524288",
  "第 524 章",
  "524 tokens",
  "503 Service Unavailable",
  "504 Gateway Timeout",
  undefined
])("非 524 报错与普通数字不误判为 524：%j", (cause) => {
  expect(isGatewayTimeout524Error(cause)).toBe(false);
});

it("524 识别可处理循环引用", () => {
  const cause: { cause?: unknown } = {};
  cause.cause = cause;
  expect(isGatewayTimeout524Error(cause)).toBe(false);
});

it.each([
  "504 Gateway Timeout",
  "Model request failed (HTTP 504)",
  "OpenAI completions request failed (504)",
  "504 等待上游响应超时",
  { statusCode: 504 }
])("识别 HTTP 504 网关超时：%j", (cause) => {
  expect(isGatewayTimeout504Error(cause)).toBe(true);
});

it.each(["504 tokens", "5040ms", "524: A timeout occurred", undefined])(
  "非 504 文案不误判为 504：%j",
  (cause) => {
    expect(isGatewayTimeout504Error(cause)).toBe(false);
  }
);

it("解析单次请求首包与空闲看门狗超时", () => {
  expect(
    parseModelRequestTimeout("Model first-content timeout (300000 ms)")
  ).toEqual({
    phase: "first-content",
    timeoutMs: 300_000
  });
  expect(
    parseModelRequestTimeout({ errorMessage: "Model idle timeout (60000 ms)" })
  ).toEqual({
    phase: "idle",
    timeoutMs: 60_000
  });
  expect(parseModelRequestTimeout("network timeout")).toBeUndefined();
});

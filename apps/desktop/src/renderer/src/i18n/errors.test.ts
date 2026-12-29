import { afterEach, describe, expect, it } from "vitest";
import {
  formatError,
  formatModelProviderError,
  getErrorCode,
  getErrorDetail,
  getErrorPayload
} from "./errors";
import { setAppLanguage } from "./index";

afterEach(() => setAppLanguage("zh-CN", "zh-CN"));

describe("structured application errors", () => {
  it("directs Pi team requests to the plugin retry action", () => {
    const error = { code: "local_agent.install", message: "internal details" };
    expect(formatError(error, "fallback")).toContain("重试安装");
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "fallback")).toContain("pi-subagents");
    expect(formatError(error, "fallback")).toContain("Retry installation");
  });

  it("explains content restrictions while preserving raw provider diagnostics", () => {
    const raw = "Provider stopped with: PROHIBITED_CONTENT";
    const error = { code: "pi_agent.provider_error", message: raw };
    expect(formatError(error, "fallback")).toContain("内容限制");
    expect(formatError(error, "fallback")).toContain("会话历史和作品上下文");
    expect(formatError(error, "fallback")).toContain("反代服务");
    expect(formatError(error, "fallback")).toContain("PROHIBITED_CONTENT");
    expect(getErrorDetail(error)).toContain("内容限制");
    expect(getErrorPayload(error)?.message).toBe(raw);
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "fallback")).toContain("content restriction");
    expect(formatModelProviderError(raw)).toContain("PROHIBITED_CONTENT");
    expect(formatModelProviderError("503 Service Unavailable")).toBe(
      "503 Service Unavailable"
    );
    expect(
      formatError(new Error("Gateway failed", { cause: error }), "fallback")
    ).toContain("content restriction");
  });

  it("explains an output block without blaming the prompt or rewriting the stored error", () => {
    const raw = "Output data may contain inappropriate content.";
    const error = { code: "pi_agent.provider_error", message: raw };
    const zh = formatModelProviderError(raw);
    expect(zh).toContain("回复可能含有不当内容");
    expect(formatError(error, "fallback")).toBe(zh);
    expect(getErrorPayload(error)?.message).toBe(raw);
    setAppLanguage("en-US", "zh-CN");
    expect(formatModelProviderError(raw)).toContain("the reply may contain");
  });

  it("explains unsupported developer role errors and points to advanced settings", () => {
    const raw =
      "messages[0].role: Input should be 'system', 'user', 'assistant' or 'tool'";
    const error = { code: "pi_agent.provider_error", message: raw };
    expect(formatError(error, "fallback")).toContain("developer");
    expect(formatError(error, "fallback")).toContain("高级配置");
    expect(formatError(error, "fallback")).toContain("不支持 developer 角色");
    expect(formatModelProviderError(raw)).toContain("高级配置");
    expect(getErrorDetail(error)).toContain("高级配置");
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "fallback")).toContain("Advanced settings");
    expect(formatError(error, "fallback")).toContain("Disable developer role");
    expect(getErrorDetail(error)).not.toContain("…");
  });

  it("localizes HTTP 524 and Cloudflare HTML gateway timeouts with actionable guidance", () => {
    const html =
      "<!DOCTYPE html><html><head><title>relay.example.com | 524: A timeout occurred</title></head><body>Error code 524</body></html>";
    const error = { code: "pi_agent.provider_error", message: html };
    const zh = formatError(error, "fallback");
    expect(zh).toContain("HTTP 524");
    expect(zh).toContain("思考强度");
    expect(zh).toContain("团队并行");
    expect(zh).not.toContain("<!DOCTYPE html>");
    expect(formatModelProviderError("Model request failed (HTTP 524)")).toBe(
      zh
    );
    expect(getErrorDetail(error)).toBe(zh);
    setAppLanguage("en-US", "zh-CN");
    const en = formatError(error, "fallback");
    expect(en).toContain("HTTP 524");
    expect(en).toContain("thinking effort");
    expect(en).not.toContain("<!DOCTYPE html>");
    expect(getErrorDetail(error)).not.toContain("…");
  });

  it("localizes per-request first-content and idle timeouts", () => {
    expect(
      formatModelProviderError("Model first-content timeout (300000 ms)")
    ).toContain("首段内容超过 5 分钟");
    expect(formatModelProviderError("Model idle timeout (60000 ms)")).toContain(
      "超过 1 分钟"
    );
    setAppLanguage("en-US", "zh-CN");
    expect(
      formatModelProviderError("Model first-content timeout (300000 ms)")
    ).toContain("5 min");
  });

  it("localizes the authoritative prompt budget without exposing diagnostic text", () => {
    const error = {
      code: "session.prompt_budget_exceeded",
      message: "fixture diagnostic",
      details: {
        inputTokens: 60_000,
        maxInputTokens: 57_600,
        budgetTokens: 64_000
      }
    };
    expect(formatError(error, "fallback")).toContain("预留 10% 余量");
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "fallback")).toContain("10% reserve");
    expect(formatError(error, "fallback")).toContain("64,000-token");
    expect(formatError(error, "fallback")).not.toContain(error.message);
    expect(
      formatError(
        { ...error, details: { ...error.details, inputTokens: Infinity } },
        "fallback"
      )
    ).toBe("fallback");
  });

  it("shows actionable local storage causes without revealing raw diagnostic content", () => {
    const error = {
      code: "renderer_state.command_failed",
      message: "fixture private manuscript",
      details: {
        storageCode: "permission_denied",
        nativeCode: "EACCES",
        phase: "database-open"
      }
    };
    expect(formatError(error, "智能体请求受理失败。")).toContain(
      "用户数据目录无法写入"
    );
    expect(formatError(error, "fallback")).toContain(
      "permission_denied/EACCES"
    );
    expect(formatError(error, "fallback")).not.toContain(
      "fixture private manuscript"
    );
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "fallback")).toContain("not writable");
    expect(
      formatError(
        { ...error, details: { storageCode: "migration_duplicate_message" } },
        "fallback"
      )
    ).toContain("migration_duplicate_message");
  });

  it("localizes by stable code while preserving diagnostics and data", () => {
    const error = {
      code: "catalog.conflict",
      message: "original diagnostic",
      details: { expectedRevision: "before", actualRevision: "after" }
    };
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "Save failed")).toBe(
      "The local file changed elsewhere. Reload it and review your changes."
    );
    expect(getErrorCode(error)).toBe("catalog.conflict");
    expect(getErrorPayload(error)).toEqual(error);
    setAppLanguage("zh-CN", "en-US");
    expect(formatError(error, "保存失败")).toContain(
      "本地文件已在其他位置更新"
    );
  });

  it("localizes built-in read-only catalog rejections clearly in Chinese and English", () => {
    const error = {
      code: "catalog.builtin_readonly",
      message: "内置资料库为只读，不能修改，请先复制后再自定义。"
    };
    expect(getErrorCode(error)).toBe("catalog.builtin_readonly");
    expect(formatError(error, "创建资料条目失败。")).toContain("内置资料库");
    expect(formatError(error, "创建资料条目失败。")).toContain("只读");
    expect(formatError(error, "创建资料条目失败。")).not.toBe(
      "创建资料条目失败。"
    );
    setAppLanguage("en-US", "zh-CN");
    expect(formatError(error, "Could not create entry.")).toContain(
      "read-only"
    );
    expect(formatError(error, "Could not create entry.")).not.toBe(
      "Could not create entry."
    );
  });

  it("localizes virtual directory root validation codes by conflict source in Chinese and English", () => {
    const cases: Array<readonly [string, string, string]> = [
      [
        "virtualDirectory.root.overlaps_workspace",
        "工作目录",
        "workspace folder"
      ],
      [
        "virtualDirectory.root.overlaps_user_data",
        "用户数据目录",
        "user data folder"
      ],
      [
        "virtualDirectory.root.overlaps_configuration",
        "配置目录",
        "configuration folder"
      ],
      [
        "virtualDirectory.root.overlaps_installation",
        "安装目录",
        "installation folder"
      ],
      ["virtualDirectory.root.protected_system", "系统目录", "system folder"],
      ["virtualDirectory.root.protected_home", "用户主目录", "home folder"],
      ["virtualDirectory.root.symlink", "符号链接", "symbolic links"],
      ["virtualDirectory.root.git_repository", "Git 仓库", "Git repository"],
      ["virtualDirectory.root.not_empty", "非空", "not empty"],
      ["virtualDirectory.root.not_absolute", "绝对路径", "absolute path"]
    ];

    for (const [code, zhNeedle, enNeedle] of cases) {
      const error = {
        code,
        message: "Directory overlaps a protected path: /raw/path"
      };
      setAppLanguage("zh-CN", "zh-CN");
      const zh = formatError(error, "同步失败");
      expect(zh).toContain(zhNeedle);
      expect(zh).not.toContain("Directory overlaps");

      setAppLanguage("en-US", "zh-CN");
      const en = formatError(error, "Sync failed");
      expect(en).toContain(enNeedle);
      expect(en).not.toContain("/raw/path");
    }
  });

  it("uses the caller's translated fallback for unknown remote codes", () => {
    expect(
      formatError(
        { code: "unknown.failure", message: "diagnostic" },
        "Could not save"
      )
    ).toBe("Could not save");
    expect(formatError(new Error("local validation"), "Could not save")).toBe(
      "local validation"
    );
    expect(
      getErrorCode(new Error("catalog.conflict: arbitrary text"))
    ).toBeUndefined();
    expect(
      formatError(
        Object.assign(new Error("Pending review"), { code: "session_busy" }),
        "Could not delete"
      )
    ).toBe("Pending review");
    expect(getErrorCode({ code: "catalog.conflict" })).toBeUndefined();
  });
});

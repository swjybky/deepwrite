import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./create-desktop-window.ts", import.meta.url),
  "utf8"
);

describe("Zhuque detection webview security", () => {
  it("enables only a constrained, sandboxed Tencent webview", () => {
    expect(source).toContain(
      '!detached || detached.key === "more-feature:zhuque-detection"'
    );
    expect(source).toContain("!webviewTag ||");
    expect(source).toContain('"will-attach-webview"');
    expect(source).toContain("webPreferences.nodeIntegration = false");
    expect(source).toContain("webPreferences.contextIsolation = true");
    expect(source).toContain("webPreferences.sandbox = true");
    expect(source).toContain(
      "new URL(rawUrl).origin === ZHUQUE_DETECTION_ORIGIN"
    );
  });
});

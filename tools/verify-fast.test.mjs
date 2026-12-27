import { describe, expect, it } from "vitest";
import { parseTypecheckArgs, selectTypecheckProjects } from "./typecheck.mjs";
import {
  parseVerifyFastArgs,
  planFastChecks,
  resolveDirectTestFiles
} from "./verify-fast.mjs";

describe("typecheck project selection", () => {
  it("selects only web when renderer files change", () => {
    const projects = selectTypecheckProjects([
      "apps/desktop/src/renderer/src/components/ModelPickerPanel.vue"
    ]);
    expect(projects.map((p) => p.id)).toEqual(["web"]);
  });

  it("selects only node when main or utility files change", () => {
    const projects = selectTypecheckProjects([
      "apps/desktop/src/main/antigravity.ts",
      "apps/desktop/src/utilities/antigravity-run.ts"
    ]);
    expect(projects.map((p) => p.id)).toEqual(["node"]);
  });

  it("propagates package changes to dependent tsconfigs", () => {
    expect(
      selectTypecheckProjects(["packages/pi-runtime-adapter/src/index.ts"]).map(
        (p) => p.id
      )
    ).toEqual(["node", "pi-runtime-adapter"]);

    expect(
      selectTypecheckProjects(["packages/contracts/src/antigravity.ts"]).map(
        (p) => p.id
      )
    ).toEqual(["web", "node", "contracts", "pi-runtime-adapter"]);

    expect(
      selectTypecheckProjects(["packages/shared/src/index.ts"]).map((p) => p.id)
    ).toEqual(["web", "node", "contracts", "shared", "pi-runtime-adapter"]);
  });

  it("returns no projects for tool scripts and docs", () => {
    expect(
      selectTypecheckProjects(["tools/verify-fast.mjs", "docs/verification.md"])
    ).toEqual([]);
  });

  it("allows CI to opt into incremental typecheck via flag or env", () => {
    expect(parseTypecheckArgs([], { CI: "true" }).incremental).toBe(false);
    expect(
      parseTypecheckArgs(["--incremental"], { CI: "true" }).incremental
    ).toBe(true);
    expect(
      parseTypecheckArgs([], {
        CI: "true",
        DEEPWRITE_TYPECHECK_INCREMENTAL: "1"
      }).incremental
    ).toBe(true);
    expect(
      parseTypecheckArgs(["--incremental", "--no-cache"], { CI: "true" })
        .incremental
    ).toBe(false);
  });
});

describe("verify-fast planning", () => {
  it("parses CLI flags and positional files", () => {
    expect(
      parseVerifyFastArgs([
        "--base",
        "HEAD~1",
        "--related",
        "--no-typecheck",
        "tools/verify-fast.mjs"
      ])
    ).toEqual({
      base: "HEAD~1",
      related: true,
      runTests: true,
      runTypecheck: false,
      help: false,
      files: ["tools/verify-fast.mjs"]
    });
  });

  it("matches direct and colocated test files without scanning unrelated folders", () => {
    const fakeDirs = {
      "apps/desktop/src/main": [
        "antigravity.ts",
        "antigravity.test.ts",
        "antigravity-login.test.ts",
        "other.test.ts"
      ],
      "packages/shared/src": [
        "index.ts",
        "index.test.ts",
        "index-other.test.ts"
      ],
      "tools/dwtest": ["cli.mjs", "dwtest.test.mjs"]
    };

    const tests = resolveDirectTestFiles(
      [
        "apps/desktop/src/main/antigravity.ts",
        "packages/shared/src/index.ts",
        "tools/dwtest/lib/ui.mjs"
      ],
      { listDir: (dir) => fakeDirs[dir] ?? [] }
    );

    expect(tests).toEqual([
      "apps/desktop/src/main/antigravity-login.test.ts",
      "apps/desktop/src/main/antigravity.test.ts",
      "packages/shared/src/index.test.ts",
      "tools/dwtest/dwtest.test.mjs"
    ]);
  });

  it("enables boundary and i18n checks only when renderer sources change", () => {
    const rendererPlan = planFastChecks(
      ["apps/desktop/src/renderer/src/components/ModelPickerPanel.vue"],
      { listDir: () => [] }
    );
    expect(rendererPlan.runBoundary).toBe(true);
    expect(rendererPlan.runI18n).toBe(true);
    expect(rendererPlan.typecheckProjects.map((p) => p.id)).toEqual(["web"]);

    const mainPlan = planFastChecks(["apps/desktop/src/main/antigravity.ts"], {
      listDir: () => []
    });
    expect(mainPlan.runBoundary).toBe(false);
    expect(mainPlan.runI18n).toBe(false);
    expect(mainPlan.typecheckProjects.map((p) => p.id)).toEqual(["node"]);
  });
});

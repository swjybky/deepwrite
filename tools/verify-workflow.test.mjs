import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const desktopRequire = createRequire(
  new URL("../apps/desktop/package.json", import.meta.url)
);
const yaml = createRequire(desktopRequire.resolve("electron-builder"))(
  "js-yaml"
);
const workflow = yaml.load(
  await readFile(
    new URL("../.github/workflows/verify.yml", import.meta.url),
    "utf8"
  )
);

it("runs required verification for skill Markdown and document-only changes", () => {
  expect(workflow.on.pull_request).toBeNull();
  expect(workflow.on.push).toEqual({ branches: ["main"] });
  expect(workflow.jobs.checks.if).toBeUndefined();
  expect(workflow.jobs["test-linux-regular"].if).toBeUndefined();
  expect(workflow.jobs["test-windows-regular"].if).toBeUndefined();
});

// The renderer startup budget (Zod kept out of the startup graph) rides on every
// production build, so verify and CI cannot skip it.
it("runs the renderer startup budget as part of the desktop build", async () => {
  const pkg = JSON.parse(
    await readFile(
      new URL("../apps/desktop/package.json", import.meta.url),
      "utf8"
    )
  );
  expect(pkg.scripts.build).toMatch(
    /&& node \.\.\/\.\.\/tools\/check-renderer-build\.mjs$/
  );
});

import { readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, resolve, sep } from "node:path";

const root = resolve("apps/desktop/src/renderer/src");
const requireDesktop = createRequire(resolve("apps/desktop/package.json"));
const { parse } = requireDesktop("vue/compiler-sfc");
const ts = createRequire(resolve("package.json"))("typescript");
const baselinePath = resolve("tools/i18n-script-baseline.json");
const updateBaseline = process.argv.includes("--update-baseline");
const displayAttributes = new Set([
  "title",
  "placeholder",
  "aria-label",
  "accessible-label",
  "alt",
  "label",
  "description",
  "empty-text",
  "confirm-label",
  "cancel-label"
]);
const hasChinese = /\p{Script=Han}/u;
const violations = [];

const scriptExcluded = /\.(test|test-support)\.ts$|\.d\.ts$/;

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return collect(path);
      return /\.(vue|template\.html|ts)$/.test(entry.name) &&
        !scriptExcluded.test(entry.name)
        ? [path]
        : [];
    })
  );
  return groups.flat();
}

const isMessageResource = (path) =>
  relative(root, path).split(sep).includes("messages");

/** Han string and template literals outside registerFeatureMessages(...) calls. */
function countScriptHan(code, path) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  let count = 0;
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "registerFeatureMessages"
    )
      return;
    if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      hasChinese.test(node.text)
    )
      count += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count;
}

function inspect(node, file) {
  if (node.type === 2 && hasChinese.test(node.content)) {
    violations.push(
      `${file}:${node.loc.start.line}: untranslated template text`
    );
  }
  for (const attribute of node.props ?? []) {
    if (
      attribute.type === 6 &&
      displayAttributes.has(attribute.name) &&
      attribute.value &&
      hasChinese.test(attribute.value.content)
    ) {
      violations.push(
        `${file}:${attribute.loc.start.line}: untranslated ${attribute.name}`
      );
    }
  }
  for (const child of node.children ?? []) inspect(child, file);
}

const scriptCounts = {};
for (const path of await collect(root)) {
  const contents = await readFile(path, "utf8");
  const file = relative(process.cwd(), path).split(sep).join("/");
  if (path.endsWith(".ts")) {
    if (isMessageResource(path)) continue;
    const count = countScriptHan(contents, path);
    if (count) scriptCounts[file] = count;
    continue;
  }
  const source = path.endsWith(".template.html")
    ? `<template>${contents}</template>`
    : contents;
  const { descriptor, errors } = parse(source, { filename: path });
  if (errors.length) {
    violations.push(`${file}: template parse failed`);
    continue;
  }
  if (descriptor.template?.ast) inspect(descriptor.template.ast, file);
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    const count = block ? countScriptHan(block.content, path) : 0;
    if (count) scriptCounts[file] = (scriptCounts[file] ?? 0) + count;
  }
}

// Existing Han literals in scripts are frozen per file: AI prompts, stored
// file titles and Chinese domain keys stay, while UI text moves to messages.
const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
for (const [file, count] of Object.entries(scriptCounts)) {
  const allowed = baseline[file] ?? 0;
  if (count > allowed)
    violations.push(
      `${file}: ${count} Han literals in script (baseline ${allowed}); move user-visible text to i18n messages`
    );
}
const stale = Object.entries(baseline).filter(
  ([file, allowed]) => (scriptCounts[file] ?? 0) < allowed
);
if (updateBaseline && !violations.length) {
  const next = Object.fromEntries(
    Object.keys(scriptCounts)
      .sort()
      .map((file) => [file, scriptCounts[file]])
  );
  await writeFile(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Updated ${relative(process.cwd(), baselinePath)}.`);
} else {
  for (const [file, allowed] of stale)
    violations.push(
      `${file}: script Han literals dropped to ${scriptCounts[file] ?? 0} (baseline ${allowed}); run node tools/check-i18n.mjs --update-baseline`
    );
}

if (violations.length) {
  console.error(violations.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    "Interface localization check passed: template text, display attributes, and script literals use language resources."
  );
}

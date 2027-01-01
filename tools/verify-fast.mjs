#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runTypecheck, selectTypecheckProjects } from "./typecheck.mjs";

const toolsDirectory = dirname(fileURLToPath(import.meta.url));
const defaultWorkspaceRoot = resolve(toolsDirectory, "..");

const IGNORED_PREFIXES = [
  ".git/",
  ".agents/",
  ".codex/",
  ".claude/",
  ".pi/",
  "node_modules/",
  "out/",
  "dist/",
  "release/",
  "coverage/",
  "test/"
];

const ESLINT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".vue"]);
const PRETTIER_IGNORED_PREFIXES = ["docs/"];
const PRETTIER_IGNORED_NAMES = new Set(["LICENSE", "pnpm-lock.yaml"]);
const VITEST_ROOT_PREFIXES = [
  "packages/",
  "tools/",
  "apps/desktop/src/main/",
  "apps/desktop/src/utilities/",
  "apps/desktop/src/extras/",
  "apps/desktop/src/renderer/"
];
const TEST_FILE_PATTERN = /\.test\.(?:ts|mjs)$/u;

const HELP = `用法：pnpm verify:fast [选项] [文件路径...]

仅对当前改动（或指定文件）并行执行最小快速校验：
  1. Prettier（仅改动文件）
  2. ESLint（仅改动的 js/mjs/cjs/ts/vue）
  3. 渲染进程边界 / i18n 守卫（仅改动命中对应区域时）
  4. 增量 Typecheck（仅受影响的 tsconfig，逐个跑，全机排队）
  5. Vitest（默认仅跑改动的测试和同目录匹配测试；加 --related 扫描导入依赖图）

选项：
  --base <ref>    与指定 git 引用对比（含未提交改动），如 --base HEAD~1
  --related       改用 vitest related 扫描依赖图（覆盖更广，但较慢）
  --no-tests      跳过 Vitest，只跑静态检查与类型检查
  --no-typecheck  跳过类型检查
  -h, --help      显示帮助
`;

function normalizeRelPath(file) {
  return file.replaceAll("\\", "/").replace(/^\.\//, "");
}

function isIgnoredPath(relPath) {
  return (
    IGNORED_PREFIXES.some((prefix) => relPath.startsWith(prefix)) ||
    relPath.includes("/node_modules/") ||
    relPath.includes("/out/") ||
    relPath.includes("/dist/")
  );
}

export function parseVerifyFastArgs(argv) {
  let base;
  let related = false;
  let runTests = true;
  let runTypecheckFlag = true;
  let help = false;
  const files = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--related") {
      related = true;
    } else if (arg === "--no-tests") {
      runTests = false;
    } else if (arg === "--no-typecheck") {
      runTypecheckFlag = false;
    } else if (arg === "--base") {
      const value = argv[index + 1];
      if (!value || value.startsWith("-")) {
        throw new Error("--base requires a git ref (e.g. --base HEAD~1)");
      }
      base = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      files.push(arg);
    }
  }

  return {
    base,
    related,
    runTests,
    runTypecheck: runTypecheckFlag,
    help,
    files
  };
}

function runGitLines(args, workspaceRoot) {
  const result = spawnSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: workspaceRoot,
    encoding: "utf8"
  });
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`
    );
  }
  return result.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

function collectTargetFiles(options, workspaceRoot) {
  const rawFiles =
    options.files.length > 0
      ? options.files.map((file) =>
          relative(workspaceRoot, resolve(workspaceRoot, file))
        )
      : [
          ...runGitLines(
            [
              "diff",
              "--name-only",
              "--diff-filter=ACMR",
              options.base ?? "HEAD"
            ],
            workspaceRoot
          ),
          ...runGitLines(
            ["ls-files", "--others", "--exclude-standard"],
            workspaceRoot
          )
        ];

  const unique = new Set();
  for (const rawFile of rawFiles) {
    const relPath = normalizeRelPath(rawFile);
    if (!relPath || relPath.startsWith("../") || isIgnoredPath(relPath)) {
      continue;
    }
    if (existsSync(resolve(workspaceRoot, relPath))) {
      unique.add(relPath);
    }
  }
  return [...unique].sort();
}

export function isVitestEligibleFile(relPath) {
  return VITEST_ROOT_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

export function resolveDirectTestFiles(
  changedFiles,
  { workspaceRoot = defaultWorkspaceRoot, listDir } = {}
) {
  const testFiles = new Set();
  const dirCache = new Map();

  const readSiblings = (relDir) => {
    if (dirCache.has(relDir)) return dirCache.get(relDir);
    let entries = [];
    if (listDir) {
      entries = listDir(relDir) ?? [];
    } else {
      const absDir = resolve(workspaceRoot, relDir);
      if (existsSync(absDir)) {
        entries = readdirSync(absDir);
      }
    }
    dirCache.set(relDir, entries);
    return entries;
  };

  for (const rawFile of changedFiles) {
    const relPath = normalizeRelPath(rawFile);
    if (!isVitestEligibleFile(relPath)) continue;

    if (TEST_FILE_PATTERN.test(relPath)) {
      testFiles.add(relPath);
      continue;
    }

    if (relPath.startsWith("tools/dwtest/lib/")) {
      const dwtestSuite = "tools/dwtest/dwtest.test.mjs";
      if (listDir) {
        if (readSiblings("tools/dwtest").includes("dwtest.test.mjs")) {
          testFiles.add(dwtestSuite);
        }
      } else if (existsSync(resolve(workspaceRoot, dwtestSuite))) {
        testFiles.add(dwtestSuite);
      }
      continue;
    }

    const ext = extname(relPath);
    if (!ESLINT_EXTENSIONS.has(ext)) continue;

    const relDir = normalizeRelPath(dirname(relPath));
    const stem = basename(relPath, ext);
    const siblings = readSiblings(relDir);
    const allowHyphenPrefix = stem !== "index" && stem.length >= 4;

    for (const sibling of siblings) {
      if (!TEST_FILE_PATTERN.test(sibling)) continue;
      const matchesExact =
        sibling === `${stem}.test.ts` || sibling === `${stem}.test.mjs`;
      const matchesDotVariant = sibling.startsWith(`${stem}.`);
      const matchesHyphenVariant =
        allowHyphenPrefix && sibling.startsWith(`${stem}-`);

      if (matchesExact || matchesDotVariant || matchesHyphenVariant) {
        testFiles.add(relDir === "." ? sibling : `${relDir}/${sibling}`);
      }
    }
  }

  return [...testFiles].sort();
}

export function planFastChecks(
  changedFiles,
  {
    related = false,
    runTests = true,
    runTypecheck: includeTypecheck = true,
    workspaceRoot = defaultWorkspaceRoot,
    listDir
  } = {}
) {
  const normalized = changedFiles.map(normalizeRelPath);

  const prettierFiles = normalized.filter(
    (file) =>
      !file.endsWith(".md") &&
      !PRETTIER_IGNORED_NAMES.has(basename(file)) &&
      !PRETTIER_IGNORED_PREFIXES.some((prefix) => file.startsWith(prefix))
  );

  const eslintFiles = normalized.filter((file) =>
    ESLINT_EXTENSIONS.has(extname(file))
  );

  const runBoundary = normalized.some(
    (file) =>
      file.startsWith("apps/desktop/src/renderer/") ||
      file === "packages/contracts/src/renderer.ts" ||
      file === "tools/check-renderer-boundary.mjs"
  );

  const runI18n = normalized.some(
    (file) =>
      (file.startsWith("apps/desktop/src/renderer/src/") &&
        /\.(vue|template\.html|ts)$/.test(file)) ||
      file === "tools/check-i18n.mjs" ||
      file === "tools/i18n-script-baseline.json"
  );

  const typecheckProjects = includeTypecheck
    ? selectTypecheckProjects(normalized)
    : [];

  const directTests =
    runTests && !related
      ? resolveDirectTestFiles(normalized, { workspaceRoot, listDir })
      : [];

  const relatedTargets =
    runTests && related
      ? normalized.filter(
          (file) =>
            isVitestEligibleFile(file) && ESLINT_EXTENSIONS.has(extname(file))
        )
      : [];

  return {
    prettierFiles,
    eslintFiles,
    runBoundary,
    runI18n,
    typecheckProjects,
    directTests,
    relatedTargets
  };
}

function runNodeScript(name, scope, entryArgs, workspaceRoot) {
  const startedAt = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, entryArgs, {
      cwd: workspaceRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
    child.once("error", (error) => {
      resolvePromise({
        name,
        scope,
        status: "FAIL",
        durationMs: performance.now() - startedAt,
        output: `${output}\n${error.message}`.trim()
      });
    });
    child.once("close", (code, signal) => {
      const ok = code === 0;
      const suffix =
        !ok && signal ? `\nProcess terminated by signal ${signal}` : "";
      resolvePromise({
        name,
        scope,
        status: ok ? "PASS" : "FAIL",
        durationMs: performance.now() - startedAt,
        output: `${output}${suffix}`.trim()
      });
    });
  });
}

async function executeFastVerify(
  options,
  workspaceRoot = defaultWorkspaceRoot
) {
  const startedAt = performance.now();
  const changedFiles = collectTargetFiles(options, workspaceRoot);

  if (changedFiles.length === 0) {
    console.log(
      "verify:fast: 未检测到可校验的改动文件（可用 --base HEAD~1 或传入文件路径）。"
    );
    return true;
  }

  const plan = planFastChecks(changedFiles, {
    related: options.related,
    runTests: options.runTests,
    runTypecheck: options.runTypecheck,
    workspaceRoot
  });

  console.log(
    `verify:fast: 检测到 ${changedFiles.length} 个改动文件，开始并行快速校验...`
  );

  const tasks = [];

  if (plan.prettierFiles.length > 0) {
    tasks.push(
      runNodeScript(
        "prettier",
        `${plan.prettierFiles.length} files`,
        [
          resolve(workspaceRoot, "node_modules/prettier/bin/prettier.cjs"),
          "--check",
          "--ignore-unknown",
          ...plan.prettierFiles
        ],
        workspaceRoot
      )
    );
  } else {
    tasks.push(
      Promise.resolve({
        name: "prettier",
        scope: "0 files",
        status: "SKIP",
        durationMs: 0,
        output: ""
      })
    );
  }

  if (plan.eslintFiles.length > 0) {
    tasks.push(
      runNodeScript(
        "eslint",
        `${plan.eslintFiles.length} files`,
        [
          resolve(workspaceRoot, "node_modules/eslint/bin/eslint.js"),
          "--max-warnings=0",
          "--no-warn-ignored",
          ...plan.eslintFiles
        ],
        workspaceRoot
      )
    );
  } else {
    tasks.push(
      Promise.resolve({
        name: "eslint",
        scope: "0 files",
        status: "SKIP",
        durationMs: 0,
        output: ""
      })
    );
  }

  if (plan.runBoundary) {
    tasks.push(
      runNodeScript(
        "boundary",
        "renderer boundary",
        [resolve(workspaceRoot, "tools/check-renderer-boundary.mjs")],
        workspaceRoot
      )
    );
  }

  if (plan.runI18n) {
    tasks.push(
      runNodeScript(
        "i18n",
        "renderer templates and scripts",
        [resolve(workspaceRoot, "tools/check-i18n.mjs")],
        workspaceRoot
      )
    );
  }

  if (plan.typecheckProjects.length > 0) {
    const scope = plan.typecheckProjects.map((p) => p.id).join(",");
    tasks.push(
      runTypecheck({
        projects: plan.typecheckProjects,
        incremental: process.env.CI !== "true",
        workspaceRoot
      }).then((summary) => ({
        name: "typecheck",
        scope,
        status: summary.ok ? "PASS" : "FAIL",
        durationMs: summary.durationMs,
        output: summary.results
          .filter((item) => !item.ok)
          .map((item) => `[${item.project.label}]\n${item.output}`)
          .join("\n\n")
      }))
    );
  } else {
    tasks.push(
      Promise.resolve({
        name: "typecheck",
        scope: options.runTypecheck ? "0 projects affected" : "disabled",
        status: "SKIP",
        durationMs: 0,
        output: ""
      })
    );
  }

  if (!options.runTests) {
    tasks.push(
      Promise.resolve({
        name: "vitest",
        scope: "disabled",
        status: "SKIP",
        durationMs: 0,
        output: ""
      })
    );
  } else if (options.related && plan.relatedTargets.length > 0) {
    tasks.push(
      runNodeScript(
        "vitest",
        `related (${plan.relatedTargets.length} targets)`,
        [
          resolve(workspaceRoot, "node_modules/vitest/vitest.mjs"),
          "related",
          "--run",
          "--passWithNoTests",
          ...plan.relatedTargets
        ],
        workspaceRoot
      )
    );
  } else if (!options.related && plan.directTests.length > 0) {
    tasks.push(
      runNodeScript(
        "vitest",
        `${plan.directTests.length} direct test files`,
        [
          resolve(workspaceRoot, "node_modules/vitest/vitest.mjs"),
          "run",
          "--passWithNoTests",
          ...plan.directTests
        ],
        workspaceRoot
      )
    );
  } else {
    tasks.push(
      Promise.resolve({
        name: "vitest",
        scope: "0 matched tests (use --related or dwtest)",
        status: "SKIP",
        durationMs: 0,
        output: ""
      })
    );
  }

  const results = await Promise.all(tasks);
  const totalSeconds = ((performance.now() - startedAt) / 1000).toFixed(2);

  for (const result of results) {
    const seconds = (result.durationMs / 1000).toFixed(2);
    console.log(
      `  ${result.status.padEnd(4)}  ${result.name.padEnd(10)} ${seconds.padStart(6)}s  (${result.scope})`
    );
  }

  const failed = results.filter((result) => result.status === "FAIL");
  if (failed.length > 0) {
    for (const item of failed) {
      if (item.output) {
        console.error(`\n--- ${item.name} (${item.scope}) ---\n${item.output}`);
      }
    }
    console.error(`\nverify:fast FAILED in ${totalSeconds}s`);
    return false;
  }

  console.log(`\nverify:fast PASSED in ${totalSeconds}s`);
  return true;
}

async function main() {
  const options = parseVerifyFastArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  const ok = await executeFastVerify(options);
  if (!ok) process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

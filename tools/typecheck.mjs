#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { withTypecheckLock } from "./typecheck-lock.mjs";

const toolsDirectory = dirname(fileURLToPath(import.meta.url));
const defaultWorkspaceRoot = resolve(toolsDirectory, "..");

export const TYPECHECK_PROJECTS = [
  {
    id: "web",
    label: "desktop:web",
    entry: "node_modules/vue-tsc/bin/vue-tsc.js",
    tsconfig: "apps/desktop/tsconfig.web.json"
  },
  {
    id: "node",
    label: "desktop:node",
    entry: "node_modules/typescript/bin/tsc",
    tsconfig: "apps/desktop/tsconfig.node.json"
  },
  {
    id: "contracts",
    label: "contracts",
    entry: "node_modules/typescript/bin/tsc",
    tsconfig: "packages/contracts/tsconfig.json"
  },
  {
    id: "shared",
    label: "shared",
    entry: "node_modules/typescript/bin/tsc",
    tsconfig: "packages/shared/tsconfig.json"
  },
  {
    id: "pi-runtime-adapter",
    label: "pi-runtime-adapter",
    entry: "node_modules/typescript/bin/tsc",
    tsconfig: "packages/pi-runtime-adapter/tsconfig.json"
  }
];

const PROJECT_BY_ID = new Map(
  TYPECHECK_PROJECTS.map((project) => [project.id, project])
);

function normalizeRelPath(file) {
  return file.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function selectTypecheckProjects(files) {
  const selectedIds = new Set();
  for (const rawFile of files) {
    const file = normalizeRelPath(rawFile);
    if (
      file === "tsconfig.base.json" ||
      file === "package.json" ||
      file === "pnpm-lock.yaml" ||
      file === "pnpm-workspace.yaml" ||
      file.startsWith("packages/shared/")
    ) {
      for (const project of TYPECHECK_PROJECTS) selectedIds.add(project.id);
      break;
    }
    if (file.startsWith("packages/contracts/")) {
      selectedIds.add("contracts");
      selectedIds.add("pi-runtime-adapter");
      selectedIds.add("node");
      selectedIds.add("web");
      continue;
    }
    if (file.startsWith("packages/pi-runtime-adapter/")) {
      selectedIds.add("pi-runtime-adapter");
      selectedIds.add("node");
      continue;
    }
    if (
      file === "apps/desktop/tsconfig.web.json" ||
      file.startsWith("apps/desktop/src/renderer/")
    ) {
      selectedIds.add("web");
      continue;
    }
    if (
      file === "apps/desktop/tsconfig.node.json" ||
      file === "apps/desktop/electron.vite.config.ts" ||
      file.startsWith("apps/desktop/src/main/") ||
      file.startsWith("apps/desktop/src/preload/") ||
      file.startsWith("apps/desktop/src/utilities/") ||
      file.startsWith("apps/desktop/src/extras/")
    ) {
      selectedIds.add("node");
    }
  }
  return TYPECHECK_PROJECTS.filter((project) => selectedIds.has(project.id));
}

function runProject(project, { workspaceRoot, incremental, cacheDir }) {
  const startedAt = performance.now();
  const args = [resolve(workspaceRoot, project.entry), "--noEmit"];
  if (incremental) {
    args.push(
      "--incremental",
      "--tsBuildInfoFile",
      join(cacheDir, `${project.id}.tsbuildinfo`)
    );
  }
  args.push("-p", resolve(workspaceRoot, project.tsconfig));

  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, {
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
        project,
        ok: false,
        durationMs: performance.now() - startedAt,
        output: `${output}\n${error.message}`.trim()
      });
    });
    child.once("close", (code, signal) => {
      const ok = code === 0;
      const suffix =
        !ok && signal ? `\nProcess terminated by signal ${signal}` : "";
      resolvePromise({
        project,
        ok,
        durationMs: performance.now() - startedAt,
        output: `${output}${suffix}`.trim()
      });
    });
  });
}

export async function runTypecheck({
  projects = TYPECHECK_PROJECTS,
  incremental = process.env.CI !== "true",
  workspaceRoot = defaultWorkspaceRoot,
  parallel = process.env.CI === "true",
  lockOptions
} = {}) {
  if (projects.length === 0) {
    return { ok: true, results: [], durationMs: 0 };
  }
  const startedAt = performance.now();
  const cacheDir = join(workspaceRoot, "node_modules/.cache/deepwrite-tsc");
  if (incremental) {
    await mkdir(cacheDir, { recursive: true });
  }
  const run = (project) =>
    runProject(project, { workspaceRoot, incremental, cacheDir });
  // vue-tsc 和 tsc 各占 2～3 GB，本机逐个跑并全机排队；CI 独占机器，仍并行。
  const results = parallel
    ? await Promise.all(projects.map(run))
    : await withTypecheckLock(async () => {
        const finished = [];
        for (const project of projects) finished.push(await run(project));
        return finished;
      }, lockOptions);
  return {
    ok: results.every((result) => result.ok),
    results,
    durationMs: performance.now() - startedAt
  };
}

export function parseTypecheckArgs(argv, env = process.env) {
  let noCache = false;
  let forceIncremental = env.DEEPWRITE_TYPECHECK_INCREMENTAL === "1";
  let projectIds;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--no-cache") {
      noCache = true;
    } else if (arg === "--incremental") {
      forceIncremental = true;
    } else if (arg === "--projects") {
      const raw = argv[index + 1] ?? "";
      index += 1;
      projectIds = raw
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  const projects = projectIds
    ? projectIds.map((id) => {
        const match = PROJECT_BY_ID.get(id);
        if (!match) {
          throw new Error(
            `Unknown typecheck project "${id}". Available: ${TYPECHECK_PROJECTS.map((p) => p.id).join(", ")}`
          );
        }
        return match;
      })
    : TYPECHECK_PROJECTS;
  return {
    projects,
    incremental: !noCache && (forceIncremental || env.CI !== "true")
  };
}

async function main() {
  const { projects, incremental } = parseTypecheckArgs(process.argv.slice(2));
  const summary = await runTypecheck({ projects, incremental });
  for (const result of summary.results) {
    const seconds = (result.durationMs / 1000).toFixed(2);
    const status = result.ok ? "PASS" : "FAIL";
    console.log(
      `[typecheck] ${status} ${result.project.label} (${seconds}s${incremental ? ", incremental" : ""})`
    );
    if (!result.ok && result.output) {
      console.error(result.output);
    }
  }
  if (!summary.ok) {
    process.exitCode = 1;
  }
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

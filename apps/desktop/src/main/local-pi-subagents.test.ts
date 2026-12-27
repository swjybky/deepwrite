import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installLocalNpmPackage } from "./local-agent-program";
import { inspectPiSubagents, installPiSubagents } from "./local-pi-subagents";

vi.mock("./local-agent-program", () => ({ installLocalNpmPackage: vi.fn() }));

let root: string;
let agentDir: string;
let target: string;
let executable: string;
const npm = vi.mocked(installLocalNpmPackage);

async function plugin(path: string, version: string) {
  await mkdir(join(path, "bundle"), { recursive: true });
  await writeFile(
    join(path, "package.json"),
    JSON.stringify({
      name: "pi-subagents",
      version,
      pi: { extensions: ["./bundle/index.js"] }
    })
  );
  await writeFile(
    join(path, "bundle", "index.js"),
    "export default function extension() {}"
  );
}

const install = (update = false) =>
  installPiSubagents({
    executable,
    cwd: root,
    tmp: root,
    proxyUrl: "http://localhost:3128",
    agentDir,
    update
  });

beforeEach(async () => {
  vi.stubEnv("PATH", dirname(process.execPath));
  root = await mkdtemp(join(tmpdir(), "dw-pi-subagents-"));
  agentDir = join(root, "pi");
  target = join(agentDir, "npm", "node_modules", "pi-subagents");
  executable = join(
    root,
    "node_modules",
    "@earendil-works",
    "pi-coding-agent",
    "dist",
    "bundle",
    "cli.js"
  );
  await mkdir(dirname(executable), { recursive: true });
  await writeFile(
    executable,
    `
    const args=process.argv.slice(2);
    const required=['--offline','--no-extensions','--no-mcp','--no-session'];
    if(!required.every(value=>args.includes(value))||process.env.OPENAI_API_KEY||!args.includes('-e'))process.exit(1);
    process.stdin.on('data',chunk=>{
      const command=JSON.parse(chunk);
      console.log(JSON.stringify({type:"response",command:command.type,id:command.id,success:true,data:{commands:[{name:"subagents"}]}}));
    });
  `
  );
  vi.stubEnv("OPENAI_API_KEY", "never-give-model-credentials-to-install-probe");
  npm.mockReset().mockImplementation(async (args) => {
    const stage = args[args.indexOf("--prefix") + 1]!;
    if (!stage.startsWith(join(agentDir, "npm", ".deepwrite-")))
      throw new Error("Unexpected target");
    await plugin(join(stage, "node_modules", "pi-subagents"), "0.91.0");
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("installs once and updates only the managed extension after Pi loads it", async () => {
  expect(await inspectPiSubagents(agentDir)).toEqual({
    status: { state: "missing" }
  });
  const neighbor = join(dirname(target), "neighbor");
  await mkdir(neighbor, { recursive: true });
  await writeFile(join(neighbor, "data"), "unrelated extension");
  await writeFile(join(agentDir, "settings.json"), "unrelated settings");
  await install();
  expect(npm).toHaveBeenCalledWith(
    expect.arrayContaining([
      "pi-subagents@latest",
      "--ignore-scripts",
      "--install-strategy=nested",
      "--no-save"
    ]),
    root,
    root,
    "http://localhost:3128"
  );
  expect(await inspectPiSubagents(agentDir)).toEqual({
    status: { state: "ready", version: "0.91.0" },
    path: target
  });
  await install();
  expect(npm).toHaveBeenCalledTimes(1);
  await install(true);
  expect(npm).toHaveBeenCalledTimes(2);
  expect(await inspectPiSubagents(agentDir)).toMatchObject({
    status: { version: "0.91.0" }
  });
  expect(await readFile(join(neighbor, "data"), "utf8")).toBe(
    "unrelated extension"
  );
  expect(await readFile(join(agentDir, "settings.json"), "utf8")).toBe(
    "unrelated settings"
  );
  expect(await readdir(join(agentDir, "npm"))).toEqual(["node_modules"]);
});

it("keeps the previous version if the download or the compatibility probe fails", async () => {
  await plugin(target, "0.91.0");
  npm.mockRejectedValueOnce(new Error("offline"));
  await expect(install(true)).rejects.toThrow("offline");
  await writeFile(
    executable,
    'console.log(JSON.stringify({type:"response",command:"get_commands",success:true,data:{commands:[]}}));'
  );
  await expect(install(true)).rejects.toThrow("could not load");
  expect(await inspectPiSubagents(agentDir)).toEqual({
    status: { state: "ready", version: "0.91.0" },
    path: target
  });
  expect(await readdir(join(agentDir, "npm"))).toEqual(["node_modules"]);
});

it("replaces obsolete or broken packages but refuses unrelated directories", async () => {
  await plugin(target, "0.86.0");
  expect((await inspectPiSubagents(agentDir)).status.state).toBe(
    "incompatible"
  );
  await install();
  expect((await inspectPiSubagents(agentDir)).status.state).toBe("ready");
  await rm(join(target, "bundle", "index.js"));
  expect((await inspectPiSubagents(agentDir)).status.state).toBe(
    "incompatible"
  );
  await writeFile(
    join(target, "package.json"),
    '{"name":"a-different-plugin"}'
  );
  await expect(install()).rejects.toThrow("Unrecognized");
  expect(npm).toHaveBeenCalledTimes(1);
});

it("never follows a redirected plugin directory", async () => {
  const outside = join(root, "outside");
  await plugin(outside, "0.86.0");
  await mkdir(dirname(target), { recursive: true });
  await symlink(outside, target, "junction");
  expect((await inspectPiSubagents(agentDir)).status.state).toBe(
    "incompatible"
  );
  await expect(install(true)).rejects.toThrow();
  expect(npm).not.toHaveBeenCalled();
  expect(
    JSON.parse(await readFile(join(outside, "package.json"), "utf8")).version
  ).toBe("0.86.0");
});

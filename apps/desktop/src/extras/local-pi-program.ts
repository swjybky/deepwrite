import { existsSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { localProgramDirectories } from "./local-agent-env";

const piEntrySuffixes = ["dist/bundle/cli.js", "dist/cli.js"].map(
  (entry) =>
    sep + join("node_modules", "@earendil-works", "pi-coding-agent", entry)
);

export function isPiNpmEntry(path: string) {
  return piEntrySuffixes.some((suffix) => path.endsWith(suffix));
}

export function piNpmPrefix(path: string) {
  const suffix = piEntrySuffixes.find((entry) => path.endsWith(entry));
  if (!suffix) return;
  const root = path.slice(0, -suffix.length);
  if (process.platform === "win32") return root;
  return root.endsWith(sep + "lib") ? root.slice(0, -4) : undefined;
}

export function nodeCommand(preferred?: string) {
  const binary = process.platform === "win32" ? "node.exe" : "node";
  const directories = localProgramDirectories();
  if (preferred) directories.unshift(preferred);
  const node = directories.map((dir) => join(dir, binary)).find(existsSync);
  if (!node) throw new Error("Node.js not found.");
  return node;
}

// Prefer the Node installed beside the selected Pi. The shell's first Node
// may be an older runtime or an environment manager that downloads one.
export function piCommand(executable: string, args: string[]) {
  const entry =
    basename(executable) === "pi" ? realpathSync(executable) : executable;
  if (!isPiNpmEntry(entry)) return { command: executable, args };
  const prefix = piNpmPrefix(entry);
  const bin =
    prefix && process.platform !== "win32" ? join(prefix, "bin") : prefix;
  return { command: nodeCommand(bin), args: [entry, ...args] };
}

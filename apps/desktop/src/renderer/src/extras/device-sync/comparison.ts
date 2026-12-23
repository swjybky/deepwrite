import type { SyncItem } from "@deepwrite/contracts/renderer";
import type { AgentTextDiffLine } from "../../types/conversation";
import { buildAgentTextDiff } from "../../utils/agentTextDiff";
import { deviceSyncT } from "./messages";

const t = deviceSyncT;

/** One line of one side. `mark` is the part that differs from the other side. */
export interface CompareLine {
  text: string;
  mark: [start: number, end: number] | null;
}
export interface CompareBlock {
  title: string;
  local: CompareLine[];
  cloud: CompareLine[];
}
/** Conflicts of a whole work and of its name are reported with these instead of a file path. */
const WHOLE_ITEM = "作品";
const ITEM_NAME = "作品名称";
const MANAGED = /(^|\.)(id|ids|kind|path|hash|schemaVersion|revision)$|At$/;

function parse(content: string | undefined): unknown {
  try {
    return content === undefined ? null : JSON.parse(content);
  } catch {
    return null;
  }
}

/** The title that the work's own index gives a file. */
function fileTitle(item: SyncItem, path: string): string {
  const visit = (value: unknown, inherited: string): string | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const own = [record.title, record.name].find(
      (name): name is string => typeof name === "string" && name !== ""
    );
    const title = own ?? inherited;
    if (record.path === path) return title;
    for (const entry of Object.values(record)) {
      const found = visit(entry, title);
      if (found !== null) return found;
    }
    return null;
  };
  for (const [name, content] of Object.entries(item.files)) {
    if (!name.endsWith(".json")) continue;
    const found = visit(parse(content), "");
    if (found) return found;
  }
  return "";
}

/** The words a person would recognise in a settings file, without ids and dates. */
function wording(content: string | undefined): string {
  const lines: string[] = [];
  const visit = (value: unknown, name: string): void => {
    if (MANAGED.test(name)) return;
    if (typeof value === "string") {
      if (value.trim()) lines.push(value);
    } else if (Array.isArray(value))
      for (const entry of value) visit(entry, name);
    else if (value && typeof value === "object")
      for (const [key, entry] of Object.entries(value)) visit(entry, key);
  };
  visit(parse(content), "");
  return lines.join("\n");
}

function markChange(a: string, b: string): [CompareLine, CompareLine] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - end - 1] === b[b.length - end - 1]
  )
    end++;
  return [
    { text: a, mark: [start, a.length - end] },
    { text: b, mark: [start, b.length - end] }
  ];
}

function sides(
  lines: AgentTextDiffLine[]
): Pick<CompareBlock, "local" | "cloud"> {
  const local: CompareLine[] = [];
  const cloud: CompareLine[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    for (
      let index = 0;
      index < Math.max(removed.length, added.length);
      index++
    ) {
      const a = removed[index];
      const b = added[index];
      if (a !== undefined && b !== undefined) {
        const [left, right] = markChange(a, b);
        local.push(left);
        cloud.push(right);
      } else if (a !== undefined) local.push({ text: a, mark: [0, a.length] });
      else if (b !== undefined) cloud.push({ text: b, mark: [0, b.length] });
    }
    removed = [];
    added = [];
  };
  for (const { type, text } of lines) {
    if (type === "deletion") removed.push(text);
    else if (type === "addition") added.push(text);
    else {
      flush();
      if (!text.trim()) continue;
      local.push({ text, mark: null });
      cloud.push({ text, mark: null });
    }
  }
  flush();
  return { local, cloud };
}

/** Where two versions of an item differ, limited to `paths` when the conflict names files. */
export function compareSyncItems(
  local: SyncItem,
  cloud: SyncItem,
  paths: string[]
): CompareBlock[] {
  const blocks: CompareBlock[] = [];
  const add = (title: string, a: string, b: string) => {
    const lines = buildAgentTextDiff(a, b, { contextLines: 1 }).hunks.flatMap(
      (hunk) => hunk.lines
    );
    if (lines.length) blocks.push({ title, ...sides(lines) });
  };
  const whole = paths.includes(WHOLE_ITEM);
  if (whole || paths.includes(ITEM_NAME))
    add(t("compareName"), local.title, cloud.title);
  const files = whole
    ? [...new Set([...Object.keys(local.files), ...Object.keys(cloud.files)])]
    : paths;
  for (const path of files) {
    const a = local.files[path];
    const b = cloud.files[path];
    if (a === b) continue;
    if (path.endsWith(".json"))
      add(t("compareSettings"), wording(a), wording(b));
    else
      add(
        fileTitle(local, path) || fileTitle(cloud, path) || t("compareText"),
        a ?? "",
        b ?? ""
      );
  }
  return blocks;
}

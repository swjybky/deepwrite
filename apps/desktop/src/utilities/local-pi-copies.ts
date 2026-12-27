import { isAbsolute, relative, sep } from "node:path";
import type { LocalAgentRuntime, LocalCopyEdit } from "@deepwrite/contracts";
import { sha256Hex } from "@deepwrite/shared/node";
import { z } from "zod";
import { mappingLocation, readMappedFile } from "./antigravity-mapping";
import { mcpText } from "./antigravity-mcp";
import { MATERIAL_INDEX_PATH } from "./work-mapping-layout";

const path = z.string().min(1).max(512);
const read = z.strictObject({
  path: path.optional(),
  offset: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(64000).optional()
});
const write = z.strictObject({ path, content: z.string().min(1).max(100000) });
const edit = z.strictObject({
  path,
  oldText: z.string().min(1).max(100000),
  newText: z.string().max(100000)
});
type CopyRead = {
  revision: string;
  complete: boolean;
  ranges: Array<[number, number]>;
};
const tools = [
  {
    name: "read",
    description:
      "Read a bound skill or material copy by its exact path. Omit path for the index. Offset and limit count characters.",
    schema: read
  },
  {
    name: "write",
    description:
      "Replace a bound copy only after reading its complete current text without pagination.",
    schema: write
  },
  {
    name: "edit",
    description:
      "Replace one unique text span that was read in the current version of a bound copy.",
    schema: edit
  }
].map(({ name, description, schema }) => ({
  name,
  description,
  inputSchema: z.toJSONSchema(schema, { target: "draft-7" })
}));

// An exact binding allowlist, even when the work still contains an unbound
// dirty copy. Core rechecks binding, read-only status and revision on write.
export function piCopyTools(
  mapping: Pick<LocalAgentRuntime, "activePaths" | "cwd" | "workId">,
  save: (edit: LocalCopyEdit) => Promise<void>,
  automatic = false
) {
  const paths = new Set(mapping.activePaths);
  const reads = new Map<string, CopyRead>();
  return {
    tools,
    async call(name: string, raw: unknown) {
      try {
        const args =
          name === "read"
            ? read.parse(raw)
            : name === "write"
              ? write.parse(raw)
              : name === "edit"
                ? edit.parse(raw)
                : undefined;
        if (!args) return mcpText("Unknown copy tool.", true);
        if (!args.path) return mcpText([...paths].join("\n"));
        // Native skill lists give absolute paths, or `r0/<skill>` in Codex.
        const path = isAbsolute(args.path)
          ? relative(mapping.cwd, args.path).replaceAll(sep, "/")
          : args.path.replace(/^r\d+\//u, ".codex/skills/");
        if (
          !paths.has(path) &&
          !(name === "read" && path === MATERIAL_INDEX_PATH)
        )
          return mcpText("Only currently bound copies are accessible.", true);
        const file = await mappingLocation(mapping.cwd, path, false);
        const bytes = file && (await readMappedFile(file));
        if (!bytes) return mcpText("Missing copy.", true);
        const previous = sha256Hex(bytes);
        const text = bytes.toString("utf8");
        if (!("content" in args) && !("oldText" in args)) {
          const offset = args.offset ?? 0;
          const end = offset + (args.limit ?? 64000);
          const prior = reads.get(path);
          const current: CopyRead =
            prior?.revision === previous
              ? prior
              : { revision: previous, complete: false, ranges: [] };
          current.ranges.push([
            Math.min(offset, text.length),
            Math.min(end, text.length)
          ]);
          if (
            args.offset === undefined &&
            args.limit === undefined &&
            end >= text.length
          )
            current.complete = true;
          reads.set(path, current);
          return mcpText(
            text.slice(offset, end) +
              (end < text.length ? "\n[Continue at offset " + end + "]" : "")
          );
        }
        const seen = reads.get(path);
        if (seen?.revision !== previous)
          return mcpText("Read the current copy before editing.", true);
        let content: string;
        if ("oldText" in args) {
          const index = text.indexOf(args.oldText);
          if (index < 0 || text.lastIndexOf(args.oldText) !== index)
            return mcpText("oldText must match exactly once.", true);
          if (
            !seen.ranges.some(
              ([start, end]) =>
                index >= start && index + args.oldText.length <= end
            )
          )
            return mcpText("Read this exact text span before editing.", true);
          content =
            text.slice(0, index) +
            args.newText +
            text.slice(index + args.oldText.length);
        } else {
          if (!seen.complete)
            return mcpText(
              "Read the complete current copy without pagination before replacing it.",
              true
            );
          content = args.content;
        }
        if (!content.trim() || content.length > 100000)
          return mcpText("Invalid copy size.", true);
        await save({ workId: mapping.workId, path, previous, content });
        reads.delete(path);
        return mcpText(
          automatic
            ? "Copy updated. DeepWrite will automatically apply eligible library changes after this run."
            : "Copy updated. Library writeback awaits review."
        );
      } catch {
        return mcpText(
          "Cannot access this copy. Check its binding, permissions and current version.",
          true
        );
      }
    }
  };
}

type Copies = ReturnType<typeof piCopyTools>;
const copyToolNames = {
  read: "read_copy",
  edit: "edit_copy",
  write: "write_copy"
};

/** The same tools beside the work tools, which already use the plain names. */
export function namedCopyTools({ tools, call }: Copies) {
  const names = new Map(
    Object.entries(copyToolNames).map(([name, shown]) => [shown, name])
  );
  return {
    tools: tools.map((tool) => ({
      ...tool,
      name: copyToolNames[tool.name as keyof typeof copyToolNames]
    })),
    call(name: string, args: unknown) {
      const original = names.get(name);
      return original === undefined ? undefined : call(original, args);
    }
  };
}

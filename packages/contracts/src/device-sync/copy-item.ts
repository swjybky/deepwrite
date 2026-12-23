import type { SyncItem } from "./schemas";

const TITLE_LIMIT = 120;

function replaceId(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map((v) => replaceId(v, from, to));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      replaceId(entry, from, to)
    ])
  );
}

/** `title（device）`, numbered when a work already has that name. */
export function syncCopyTitle(
  title: string,
  deviceName: string,
  taken: ReadonlySet<string>
): string {
  for (let index = 1; ; index++) {
    const suffix = `（${deviceName.slice(0, 40)}${index > 1 ? ` ${index}` : ""}）`;
    const next = `${[...title].slice(0, TITLE_LIMIT - suffix.length).join("")}${suffix}`;
    if (!taken.has(next)) return next;
  }
}

/** The same content as a separate item: every reference to its old identity moves along. */
export function copySyncItem(
  item: SyncItem,
  suffix: string,
  title: string
): SyncItem {
  const prefix = {
    book: "book-",
    "long-book": "longbook_",
    "skill-library": "skill-",
    "material-library": "material-"
  }[item.kind as string];
  if (!prefix) throw new Error("这类内容不能另存一份。");
  const id = `${prefix}${suffix}`;
  const files = Object.fromEntries(
    Object.entries(item.files).map(([path, content]) => {
      if (!path.endsWith(".json")) return [path, content];
      const value = replaceId(JSON.parse(content), item.id, id);
      return [
        path,
        `${JSON.stringify(
          path === "deepwrite.json" && value && typeof value === "object"
            ? { ...value, title }
            : value,
          null,
          2
        )}\n`
      ];
    })
  );
  return { ...item, id, title, files };
}

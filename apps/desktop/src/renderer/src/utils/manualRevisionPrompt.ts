import {
  MANUAL_REVISION_ANALYSIS_CHAR_BUDGET as budget,
  type ManualRevisionRecord
} from "@deepwrite/contracts/renderer";

type Locale = "zh-CN" | "en-US";

// Imported notes can themselves quote an internal storage reference.
export function redactStorageReferences(value: string) {
  return value.replace(
    /(?:\.deepwrite|manual-revisions)[\\/][^\s`"'<>）)]*|distilled-experience\.md|mr_[\w-]+\.md/giu,
    "…"
  );
}

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…";
}

export function serializeManualRevisionsForPrompt(
  records: readonly ManualRevisionRecord[],
  locale: Locale
) {
  const zh = locale === "zh-CN";
  const attachmentName = zh ? "手搓修改记录" : "Revision Records";
  const recordIds: string[] = [];
  const total = records.reduce(
    (sum, record) =>
      sum + record.changes.filter((c) => c.included === true).length,
    0
  );
  const note = zh
    ? `\n\n> 内容已截断，共选中 ${total} 处改动。仅分析上方可见内容。`
    : `\n\n> Truncated from ${total} selected changes. Analyze only the excerpts above.`;
  let content = "# " + attachmentName;
  let includedChangeCount = 0;
  let truncated = false;

  outer: for (const record of records) {
    let heading =
      "\n\n## " +
      record.title +
      "\n" +
      (zh ? "来源：" : "Source: ") +
      record.documentTitle;
    if (record.overallNote)
      heading +=
        "\n" + (zh ? "作者备注：" : "Author’s note: ") + record.overallNote;
    for (const change of record.changes) {
      if (change.included !== true) continue;
      const index = includedChangeCount + 1;
      const labels = redactStorageReferences(
        heading +
          "\n\n### " +
          (zh ? "改动 " : "Change ") +
          index +
          (change.reason
            ? "\n" + (zh ? "作者理由：" : "Author’s reason: ") + change.reason
            : "")
      );
      const before = change.before ? (zh ? "\n改前：" : "\nBefore: ") : "";
      const after = change.after ? (zh ? "\n改后：" : "\nAfter: ") : "";
      // Keep both sides of an oversized replacement, even for a single coarse change.
      const available =
        budget - content.length - labels.length - before.length - after.length;
      const beforeText = redactStorageReferences(change.before);
      const afterText = redactStorageReferences(change.after);
      const length = beforeText.length + afterText.length;
      truncated = length > available - (index < total ? note.length : 0);
      const space = available - (truncated ? note.length : 0);
      if (truncated && space < 64) break outer;
      const beforeBudget = Math.max(
        Math.floor(space / 2),
        space - afterText.length
      );
      const original = excerpt(beforeText, beforeBudget);
      content +=
        labels +
        before +
        original +
        after +
        excerpt(afterText, space - original.length);
      if (heading) recordIds.push(record.id);
      heading = "";
      includedChangeCount++;
      if (truncated) break outer;
    }
  }
  if (truncated) content += note;
  return {
    content,
    truncated,
    includedChangeCount,
    recordIds,
    attachmentName,
    mediaType: "text/plain; source=manual-revision" as const
  };
}

export function buildDistillExperiencePrompt(
  recordsCount: number,
  includedChangeCount: number,
  locale: Locale
) {
  return locale === "zh-CN"
    ? `请逐处分析附件中的 ${recordsCount} 条手搓记录（${includedChangeCount} 处改动），区分作者明示的修改理由与 AI 观察推断。先读取本书已有的沉淀经验，再提出仅针对本书的增量更新提案，若尚无则拟出初稿。`
    : `Analyze the attached revision records (${recordsCount} records, ${includedChangeCount} changes). Separate the author’s explicit reasons from AI inferences. Read this book’s existing distilled experience, then propose an incremental update for this book only, or draft it if absent.`;
}

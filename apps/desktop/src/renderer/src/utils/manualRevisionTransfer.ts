import type {
  ManualRevisionInput,
  ManualRevisionResult,
  ManualRevisionsApi,
  PublicManualRevisionRecord
} from "@deepwrite/contracts/renderer";
import {
  appendManualRevisionExperience,
  joinManualRevisionShareFile,
  manualRevisionShareFileName,
  manualRevisionShareFileTitle,
  splitManualRevisionShareFile
} from "@deepwrite/shared";
import { getErrorCode } from "../i18n/errors";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
type Book = ManualRevisionInput<"readExperience">;

export interface ManualRevisionShareFile {
  title: string;
  experience: string;
  records: string[];
}

export interface ManualRevisionShareContent {
  sourceTitle: string;
  heading: string;
  /** Null leaves the experience out. */
  experience: string | null;
  /** Null leaves the records out. */
  recordIds: readonly string[] | null;
}

/** Parses UTF-8 share text; returns null when empty or invalid. */
export function parseManualRevisionShareText(
  name: string,
  text: string
): ManualRevisionShareFile | null {
  if (!text || text.includes("\0")) return null;
  const content = splitManualRevisionShareFile(text);
  if (!content.experience.trim() && !content.records.length) return null;
  return { title: manualRevisionShareFileTitle(name), ...content };
}

/** Returns null for files that are empty, too large or not UTF-8 text. */
export async function readManualRevisionShareFile(
  file: File
): Promise<ManualRevisionShareFile | null> {
  if (!file.size || file.size > MAX_FILE_BYTES) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer()
    );
  } catch {
    return null;
  }
  return parseManualRevisionShareText(file.name, text);
}

/**
 * Resolves to false when the book already has it. A write that lost the race
 * to another change is based on the newer text and tried once more.
 */
export async function appendExperienceToBook(
  api: ManualRevisionsApi,
  target: Book,
  content: string,
  heading: string
): Promise<boolean> {
  for (let retried = false; ; retried = true) {
    const current = await api.readExperience(target);
    const next = appendManualRevisionExperience(
      current.content,
      content,
      heading
    );
    if (next === null) return false;
    try {
      await api.writeExperience({
        ...target,
        content: next,
        expectedUpdatedAt: current.updatedAt ?? null
      });
      return true;
    } catch (error) {
      if (
        retried ||
        getErrorCode(error) !== "manual_revisions.experience_conflict"
      )
        throw error;
    }
  }
}

/** Resolves to false when the book already has everything that was asked for. */
export async function loadPublishedExperience(
  api: ManualRevisionsApi,
  target: Book,
  content: {
    title: string;
    heading: string;
    /** Null leaves the part out. */
    experience: string | null;
    records: readonly PublicManualRevisionRecord[] | null;
  }
): Promise<boolean> {
  // Records can hit the limit. Import them first, so a refusal adds nothing.
  const added = content.records?.length
    ? (
        await api.importRecords({
          ...target,
          sourceTitle: content.title,
          source: { kind: "published", records: [...content.records] }
        })
      ).added
    : 0;
  const appended =
    content.experience !== null &&
    (await appendExperienceToBook(
      api,
      target,
      content.experience,
      content.heading
    ));
  return added > 0 || appended;
}

/** Adds to the target book only. Repeating it changes nothing. */
export async function shareManualRevisions(
  api: ManualRevisionsApi,
  source: Book,
  target: Book,
  content: ManualRevisionShareContent
): Promise<{ changed: boolean; invalid: number }> {
  let changed = false;
  let invalid = 0;
  // Records can hit the limit. Import them first, so a refusal adds nothing.
  if (content.recordIds) {
    const result = await api.importRecords({
      ...target,
      sourceTitle: content.sourceTitle,
      source: { kind: "book", ...source, recordIds: [...content.recordIds] }
    });
    changed = result.added > 0;
    invalid = result.invalid;
  }
  if (
    content.experience !== null &&
    (await appendExperienceToBook(
      api,
      target,
      content.experience,
      content.heading
    ))
  )
    changed = true;
  return { changed, invalid };
}

export async function buildManualRevisionShareFile(
  api: ManualRevisionsApi,
  source: Book,
  content: Omit<ManualRevisionShareContent, "heading">,
  locale: string
): Promise<{ name: string; text: string; invalid: number }> {
  const exported: ManualRevisionResult<"exportRecords"> = content.recordIds
    ? await api.exportRecords({
        ...source,
        sourceTitle: content.sourceTitle,
        recordIds: [...content.recordIds]
      })
    : { records: [], invalid: 0 };
  return {
    name: manualRevisionShareFileName(content.sourceTitle, {
      records: exported.records.length > 0,
      locale
    }),
    text: joinManualRevisionShareFile({
      experience: content.experience ?? "",
      records: exported.records
    }),
    invalid: exported.invalid
  };
}

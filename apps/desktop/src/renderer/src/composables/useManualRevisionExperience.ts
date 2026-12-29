import { computed, ref, shallowRef, watch } from "vue";
import type { ManualRevisionExperienceDocument } from "@deepwrite/contracts/renderer";
import { appendManualRevisionExperience } from "@deepwrite/shared";
import { createScopedTranslator } from "../i18n";
import { uiConfirm } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import { getErrorCode } from "../i18n/errors";
import type { ManualRevisionExperienceSource } from "../utils/manualRevisionPrompt";

const t = createScopedTranslator("components.manualRevisions");
/** How much of the experience the agent's read tool returns at once. */
const AGENT_READ_LIMIT = 50_000;

/** The unsaved text of one book's experience and the version it is based on. */
export function useManualRevisionExperience(options: {
  doc(): ManualRevisionExperienceDocument | null;
  write(
    content: string,
    expectedUpdatedAt: string | null
  ): Promise<ManualRevisionExperienceDocument>;
}) {
  const base = shallowRef<ManualRevisionExperienceDocument | null>(null);
  const draft = ref("");
  const busy = ref(false);
  const dirty = computed(() => draft.value !== (base.value?.content ?? ""));

  function reset(doc = options.doc()) {
    base.value = doc;
    draft.value = doc?.content ?? "";
  }
  // Keep the old base under unsaved text, so saving it reports the conflict.
  watch(
    options.doc,
    (doc) => {
      if (!dirty.value) reset(doc);
    },
    { immediate: true, flush: "sync" }
  );

  /** Resolves to true once the draft is on disk. */
  async function save(): Promise<boolean> {
    if (busy.value) return false;
    if (!dirty.value) return true;
    busy.value = true;
    try {
      reset(await options.write(draft.value, base.value?.updatedAt ?? null));
      uiMessage.success(t("savedExperience"));
      return true;
    } catch (error) {
      uiMessage.error(
        t(
          getErrorCode(error) === "manual_revisions.experience_conflict"
            ? "experienceConflict"
            : "writeFailed"
        )
      );
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** Asks before unsaved text is dropped; false keeps the user here. */
  async function leave(): Promise<boolean> {
    if (busy.value) return false;
    if (!dirty.value) return true;
    const discard = await uiConfirm({
      message: t("discardExperience"),
      confirmLabel: t("discard"),
      danger: true
    });
    if (discard) reset();
    return discard;
  }

  /** Adds to the draft only; the user reviews it before saving. */
  function append(sources: readonly ManualRevisionExperienceSource[]): number {
    let added = 0;
    for (const { title, content } of sources) {
      const next = appendManualRevisionExperience(
        draft.value,
        content,
        t("from", { title })
      );
      if (next === null) continue;
      draft.value = next;
      added += 1;
    }
    if (added && draft.value.length > AGENT_READ_LIMIT)
      uiMessage.warning(
        t("experienceTooLong", {
          limit: AGENT_READ_LIMIT.toLocaleString()
        })
      );
    return added;
  }

  /** Replaces the draft with loaded experience(s) for review before saving. */
  function replace(
    sources: readonly ManualRevisionExperienceSource[]
  ): boolean {
    const pieces = sources
      .map(({ content }) => content.replaceAll("\r\n", "\n").trim())
      .filter(Boolean);
    if (!pieces.length) return false;
    const next = pieces.join("\n\n") + "\n";
    if (next === draft.value) return false;
    draft.value = next;
    if (draft.value.length > AGENT_READ_LIMIT)
      uiMessage.warning(
        t("experienceTooLong", {
          limit: AGENT_READ_LIMIT.toLocaleString()
        })
      );
    return true;
  }

  return { draft, dirty, busy, save, leave, append, replace, reset };
}

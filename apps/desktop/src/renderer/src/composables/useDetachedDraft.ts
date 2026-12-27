import { nextTick, onScopeDispose, ref, shallowReactive, watch } from "vue";
import { createScopedTranslator } from "../i18n";
import { uiConfirm, uiConfirmChoice } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import { formatError } from "../i18n/errors";

const t = createScopedTranslator("components.windowFrame");
const team = ref<string | null>(null);
export function selectDetachedTeam(teamId?: string): void {
  team.value = teamId ?? null;
}

export function useDetachedTeamSelection() {
  onScopeDispose(() => selectDetachedTeam());
  return team;
}

interface Draft {
  dirty(): boolean;
  saving?(): boolean;
  save(): unknown;
}

const drafts = shallowReactive(new Set<Draft>());
const guards = new Set<() => Promise<boolean>>();

export function useDetachedDraft(draft: Draft): void {
  drafts.add(draft);
  onScopeDispose(() => drafts.delete(draft));
}

export function useDetachedCloseGuard(guard: () => Promise<boolean>): void {
  guards.add(guard);
  onScopeDispose(() => guards.delete(guard));
}

export function useTransientInputGuard(hasInput: () => boolean) {
  useDetachedCloseGuard(
    async () =>
      !hasInput() ||
      uiConfirm({
        message: t("discardInput"),
        confirmLabel: t("discard"),
        danger: true
      })
  );
}

let hasAttachments: (() => boolean) | undefined;
export function useChatTransferGuard(hasPending: () => boolean) {
  hasAttachments = hasPending;
  onScopeDispose(() => {
    if (hasAttachments === hasPending) hasAttachments = undefined;
  });
}

export async function prepareChatTransfer(): Promise<boolean> {
  return (
    !hasAttachments?.() ||
    uiConfirm({
      message: t("unsentAttachments"),
      confirmLabel: t("discard"),
      danger: true
    })
  );
}

export function hasDetachedDraft(): boolean {
  return [...drafts].some((draft) => draft.dirty() || draft.saving?.());
}

type Decision = { allow: boolean; teamId?: string };
let pending: Promise<Decision> | undefined;

export function prepareDetachedClose(): Promise<Decision> {
  return (pending ??= prepare().finally(() => {
    pending = undefined;
  }));
}

async function waitForSave(draft: Draft): Promise<void> {
  // Vue events update the parent's saving flag before the next render.
  await nextTick();
  const saving = () => drafts.has(draft) && Boolean(draft.saving?.());
  if (saving()) {
    await new Promise<void>((resolve) => {
      const stop = watch(
        saving,
        (busy) => {
          if (busy) return;
          stop();
          resolve();
        },
        { flush: "post" }
      );
    });
    await nextTick();
  }
}

async function prepare(): Promise<Decision> {
  try {
    for (const guard of guards) {
      if (!(await guard())) return { allow: false };
    }
    const open = [...drafts];
    await Promise.all(open.map(waitForSave));
    if (open.some((draft) => drafts.has(draft) && draft.dirty())) {
      const choice = await uiConfirmChoice({
        message: t("unsavedBeforeClose"),
        confirmLabel: t("save"),
        alternativeLabel: t("discard")
      });
      if (choice === "cancel") return { allow: false };
      if (choice === "confirm") {
        for (const draft of open) {
          if (!drafts.has(draft) || !draft.dirty()) continue;
          await draft.save();
          await waitForSave(draft);
          if (drafts.has(draft) && draft.dirty()) return { allow: false };
        }
        if (hasDetachedDraft()) return { allow: false };
      }
    }
    return team.value ? { allow: true, teamId: team.value } : { allow: true };
  } catch (error) {
    uiMessage.error(formatError(error, t("windowActionFailedTryAgain")));
    return { allow: false };
  }
}

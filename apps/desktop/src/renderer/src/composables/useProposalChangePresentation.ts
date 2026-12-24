import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import { computed, type ComputedRef } from "vue";
import { locale } from "../i18n";
import type { AgentEditProposal } from "../types/conversation";
import {
  buildLongProposalChangePresentation,
  type LongProposalChangePresentation,
  type LongProposalCreations
} from "../utils/longProposalChangePresentation";

interface ChangeComparison {
  locale: string;
  bookLoaded: boolean;
  proposalId: string;
  presentation: LongProposalChangePresentation;
}

/**
 * Once a save starts, a card keeps the comparison its change was made against.
 * Rebuilding it on every refresh would compare the new state with itself, and
 * would cost a book-wide simulation per card and save.
 */
export function useProposalChangePresentation(
  proposal: () => AgentEditProposal,
  workspaceIndex: () => LongWorkspaceIndexSnapshot | undefined,
  creations: () => LongProposalCreations
): ComputedRef<LongProposalChangePresentation> {
  const comparison = computed<ChangeComparison>((previous) => {
    const { id, status } = proposal();
    if (
      (status === "accepting" || status === "accepted") &&
      previous?.bookLoaded &&
      previous.proposalId === id &&
      previous.locale === locale.value
    )
      return previous;
    const index = workspaceIndex();
    return {
      locale: locale.value,
      bookLoaded: index !== undefined,
      proposalId: id,
      presentation: buildLongProposalChangePresentation(
        proposal(),
        index,
        creations()
      )
    };
  });
  return computed(() => comparison.value.presentation);
}

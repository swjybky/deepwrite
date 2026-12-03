import { LongWorkspaceOperationBatchSchema } from "@deepwrite/contracts";
import { createScopedTranslator } from "../../i18n";
import type { AgentEditProposal } from "../../types/conversation";
import { findLongWorldbuildingFile } from "../../utils/longWorldbuildingFiles";
import type { AgentConversationController } from "../useAgentConversation";
import {
  runLongProposalAccept,
  type LongProposalAcceptDeps
} from "./long-accept";
import type { AgentEditReviewRequest } from "./types";

const t = createScopedTranslator("workspace");

export function createLongWorldbuildingProposalLane(
  options: LongProposalAcceptDeps
) {
  async function acceptLongWorldbuildingFileProposal(
    conversation: AgentConversationController,
    request: Pick<AgentEditReviewRequest, "runId" | "proposalId" | "decision">,
    proposal: AgentEditProposal,
    automatic: boolean
  ): Promise<void> {
    const target = proposal.longWorldbuildingTarget;
    const isCreate = target?.file.operation === "create";
    await runLongProposalAccept(
      options,
      conversation,
      request,
      proposal,
      automatic,
      {
        target,
        unavailableMessage: t(
          "longWorldbuildingLane.theLongFormWorldbuildingFileServiceIsCurrentlyUnavailable"
        ),
        busyMessage: automatic
          ? t(
              "proposalCoordinator.otherContentInThisBookIsBeingSavedAutomatic2"
            )
          : t("proposalCoordinator.otherEditsToThisBookAreBeingSavedWait"),
        acceptingMessage: isCreate
          ? automatic
            ? t(
                "longWorldbuildingLane.automaticallyApprovingAndCreatingTheWorldbuildingFile"
              )
            : t("longWorldbuildingLane.creatingTheWorldbuildingFile")
          : automatic
            ? t(
                "longWorldbuildingLane.automaticallyApprovingAndSavingTheWorldbuildingFile"
              )
            : t("longWorldbuildingLane.savingTheWorldbuildingFile"),
        unsavedChangesMessage: t(
          "longWorldbuildingLane.theCurrentLongFormEditsAreUnsavedTheWorldbuilding"
        ),
        impactLabel: t("longWorldbuildingLane.worldbuildingFile"),
        holdStatusMessage: t(
          "longWorldbuildingLane.theFileAndRelationshipImpactHaveBeenLoadedReview"
        ),
        holdNotificationMessage: t(
          "longWorldbuildingLane.reviewTheWorldbuildingFileAndItsRelationshipImpactThen"
        ),
        impactChangedNotificationMessage: t(
          "longWorldbuildingLane.theWorldbuildingFileSRelationshipImpactHasChangedConfirm"
        ),
        fallbackErrorMessage: t(
          "longWorldbuildingLane.couldNotSaveTheWorldbuildingFileTheOriginalFile"
        ),
        refreshFailedMessage: (message) =>
          t(
            "longWorldbuildingLane.theWorldbuildingFileWasSavedButTheRefreshFailed",
            { message }
          ),
        awaitRefreshOnApply: false,
        successToastMessage: isCreate
          ? t("longWorldbuildingLane.worldbuildingFileCreated")
          : t("longWorldbuildingLane.worldbuildingFileAcceptedAndSaved"),
        acceptedStatusMessage: () =>
          isCreate
            ? automatic
              ? t(
                  "longWorldbuildingLane.automaticallyApprovedAndCreatedTheWorldbuildingFile"
                )
              : t(
                  "longWorldbuildingLane.createdTheWorldbuildingFileAndSavedItToLocal"
                )
            : t("proposalCoordinator.savedToLocalMarkdown", {
                value: automatic
                  ? t("proposalCoordinator.automaticallyApprovedAnd")
                  : t("proposalCoordinator.acceptedAnd")
              }),
        patchTarget: (batch, expectedImpact) => ({
          longWorldbuildingTarget: { ...target!, batch, expectedImpact }
        }),
        prepareBatch: async (api, currentTarget) => {
          const latest = await api.getWorkspaceIndex({
            bookId: currentTarget.bookId
          });
          const currentFile = findLongWorldbuildingFile(
            latest.workspaceIndex.worldbuilding,
            currentTarget.file.fileId
          );
          if (currentTarget.file.operation === "create") {
            if (currentFile) {
              return {
                kind: "conflict",
                message: t(
                  "longWorldbuildingLane.thisFileAlreadyExistsInTheWorldbuildingDirectoryNo"
                )
              };
            }
          } else if (!currentFile) {
            await options.refreshLongProposalWorkspace(currentTarget.bookId);
            return {
              kind: "conflict",
              message: t(
                "longWorldbuildingLane.theTargetWorldbuildingFileNoLongerExistsTheseChanges"
              )
            };
          }

          const batch = currentTarget.expectedImpact
            ? LongWorkspaceOperationBatchSchema.parse(currentTarget.batch)
            : LongWorkspaceOperationBatchSchema.parse({
                ...currentTarget.batch,
                operations: (() => {
                  const nextOrderByCategory = new Map<string, number>();
                  return currentTarget.batch.operations.map((operation) => {
                    if (operation.type !== "worldbuildingItem.create") {
                      return operation;
                    }
                    const category = latest.workspaceIndex.worldbuilding.find(
                      ({ id }) => id === operation.categoryId
                    );
                    if (!category || category.format !== "list") {
                      throw new Error(
                        t(
                          "longWorldbuildingLane.theWorldbuildingFileSTargetCategoryNoLongerExists"
                        )
                      );
                    }
                    const nextOrder =
                      (nextOrderByCategory.get(category.id) ??
                        category.items.length) + 1;
                    nextOrderByCategory.set(category.id, nextOrder);
                    return {
                      ...operation,
                      item: { ...operation.item, order: nextOrder }
                    };
                  });
                })()
              });
          return { kind: "ready", batch };
        }
      }
    );
  }

  return { accept: acceptLongWorldbuildingFileProposal };
}

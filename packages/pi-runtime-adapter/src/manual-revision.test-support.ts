import {
  MANUAL_REVISION_EXPERIENCE_PATH,
  type ManualRevisionExperienceDocument
} from "@deepwrite/contracts";
import type { ManualRevisionCommandExecutor } from "./manual-revision-read";

export const experience: ManualRevisionExperienceDocument = {
  workspace: "short",
  bookId: "book",
  exists: true,
  fileName: MANUAL_REVISION_EXPERIENCE_PATH,
  updatedAt: "2026-11-18T12:00:00.000Z",
  content: "少用副词，保留停顿。"
};

export const experienceExecutor: ManualRevisionCommandExecutor = async (
  command
) => {
  if (command.type !== "manualRevisions.readExperience")
    throw new Error(command.type);
  return {
    status: "accepted",
    requestId: command.id,
    payload: { ...experience, ...command.payload }
  };
};

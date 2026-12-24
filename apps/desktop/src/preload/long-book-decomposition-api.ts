import type { LongBookDecompositionApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const longBookDecompositionApi: LongBookDecompositionApi = {
  createJob: (input) => callCommand("longBookDecomposition.createJob", input),
  listJobs: () => callCommand("longBookDecomposition.listJobs"),
  getJob: (jobId, options) =>
    callCommand("longBookDecomposition.getJob", { ...options, jobId }),
  control: (input) => callCommand("longBookDecomposition.control", input),
  updateModels: (input) =>
    callCommand("longBookDecomposition.updateModels", input),
  getRegistry: (jobId) =>
    callCommand("longBookDecomposition.getRegistry", { jobId }),
  saveRegistry: (input) =>
    callCommand("longBookDecomposition.saveRegistry", input),
  listResults: (jobId) =>
    callCommand("longBookDecomposition.listResults", { jobId }),
  readUnit: (jobId, unitId) =>
    callCommand("longBookDecomposition.readUnit", { jobId, unitId })
};

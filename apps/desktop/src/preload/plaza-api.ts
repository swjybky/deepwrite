import { ipcRenderer } from "electron";
import type { PlazaApi } from "@deepwrite/contracts";
import { PLAZA_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invoke = <Result>(operation: string, input: unknown): Promise<Result> =>
  ipcRenderer.invoke(PLAZA_IPC_CHANNEL, {
    operation,
    input
  }) as Promise<Result>;

export const plaza: PlazaApi = {
  list: (input) => invoke("list", input),
  detail: (input) => invoke("detail", input),
  publish: (input) => invoke("publish", input),
  update: (input) => invoke("update", input),
  setEnabled: (input) => invoke("setEnabled", input),
  delete: (input) => invoke("delete", input),
  like: (input) => invoke("like", input),
  rate: (input) => invoke("rate", input),
  writingModels: () => invoke("writingModels", {}),
  writingRanking: (input) => invoke("writingRanking", input),
  publications: (input) => invoke("publications", input),
  installPreset: (input) => invoke("installPreset", input),
  countDownload: (input) => invoke("countDownload", input)
};

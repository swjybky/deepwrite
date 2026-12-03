import { ipcRenderer } from "electron";
import type { DeepWriteApi } from "@deepwrite/contracts";
import { FEEDBACK_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invokeFeedback = <TResult>(request: unknown): Promise<TResult> =>
  ipcRenderer.invoke(FEEDBACK_IPC_CHANNEL, request) as Promise<TResult>;

export const feedback: DeepWriteApi["feedback"] = {
  list: (filter = {}) => invokeFeedback({ operation: "list", filter }),
  submit: (input) => invokeFeedback({ operation: "submit", input }),
  image: (target) => invokeFeedback({ operation: "image", target }),
  captureWindow: () => invokeFeedback({ operation: "captureWindow" })
};

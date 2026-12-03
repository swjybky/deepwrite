import { ipcRenderer } from "electron";
import type { DeepWriteApi } from "@deepwrite/contracts";
import { AGENT_TEAM_MARKETPLACE_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invokeAgentTeamMarketplace = <TResult>(
  request: unknown
): Promise<TResult> =>
  ipcRenderer.invoke(
    AGENT_TEAM_MARKETPLACE_IPC_CHANNEL,
    request
  ) as Promise<TResult>;

export const agentTeamMarketplace: DeepWriteApi["agentTeamMarketplace"] = {
  list: (filter = {}) =>
    invokeAgentTeamMarketplace({ operation: "list", filter }),
  listMine: (filter = {}) =>
    invokeAgentTeamMarketplace({ operation: "listMine", filter }),
  detail: (target) =>
    invokeAgentTeamMarketplace({ operation: "detail", target }),
  myDetail: (target) =>
    invokeAgentTeamMarketplace({ operation: "myDetail", target }),
  publish: (input) =>
    invokeAgentTeamMarketplace({ operation: "publish", input }),
  update: (input) => invokeAgentTeamMarketplace({ operation: "update", input }),
  setEnabled: (input) =>
    invokeAgentTeamMarketplace({ operation: "setEnabled", input }),
  async delete(target) {
    await invokeAgentTeamMarketplace({ operation: "delete", target });
  },
  like: (input) => invokeAgentTeamMarketplace({ operation: "like", input }),
  install: (target) =>
    invokeAgentTeamMarketplace({ operation: "install", target })
};

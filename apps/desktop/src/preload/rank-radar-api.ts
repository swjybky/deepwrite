import { ipcRenderer } from "electron";
import type { RankRadarApi, RankRadarIpcRequest } from "@deepwrite/contracts";
import { RANK_RADAR_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invokeRankRadar = <TResult>(
  request: RankRadarIpcRequest
): Promise<TResult> =>
  ipcRenderer.invoke(RANK_RADAR_IPC_CHANNEL, request) as Promise<TResult>;

export const rankRadar: RankRadarApi = {
  open: (platform) => invokeRankRadar({ operation: "open", platform }),
  status: (platform) => invokeRankRadar({ operation: "status", platform }),
  refresh: (platform, scope) =>
    invokeRankRadar({ operation: "refresh", platform, scope }),
  board: (target) => invokeRankRadar({ operation: "board", target }),
  books: (target) => invokeRankRadar({ operation: "books", target }),
  cover: (target) => invokeRankRadar({ operation: "cover", target })
};

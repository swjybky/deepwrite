import { ipcRenderer } from "electron";
import type { DeepWriteApi } from "@deepwrite/contracts";
import { MARKETPLACE_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invokeMarketplace = <T>(request: unknown): Promise<T> =>
  ipcRenderer.invoke(MARKETPLACE_IPC_CHANNEL, request) as Promise<T>;

export const marketplace: DeepWriteApi["marketplace"] = {
  sendEmailCode: (input) =>
    invokeMarketplace({ operation: "sendEmailCode", input }),
  bindEmail: (input) => invokeMarketplace({ operation: "bindEmail", input }),
  session: (options) => invokeMarketplace({ operation: "session", ...options }),
  register: (input) => invokeMarketplace({ operation: "register", input }),
  login: (input) => invokeMarketplace({ operation: "login", input }),
  loginWithEmailCode: (input) =>
    invokeMarketplace({ operation: "loginWithEmailCode", input }),
  async resetPassword(input) {
    await invokeMarketplace({ operation: "resetPassword", input });
  },
  logout: () => invokeMarketplace({ operation: "logout" }),
  list: (filter = {}) => invokeMarketplace({ operation: "list", filter }),
  detail: (ref) => invokeMarketplace({ operation: "detail", ref }),
  listMine: (filter = {}) =>
    invokeMarketplace({ operation: "listMine", filter }),
  myDetail: (ref) => invokeMarketplace({ operation: "myDetail", ref }),
  publish: (input) => invokeMarketplace({ operation: "publish", input }),
  update: (input) => invokeMarketplace({ operation: "update", input }),
  setEnabled: (input) => invokeMarketplace({ operation: "setEnabled", input }),
  async delete(ref) {
    await invokeMarketplace({ operation: "delete", ref });
  },
  like: (input) => invokeMarketplace({ operation: "like", input }),
  previewInstall: (ref) =>
    invokeMarketplace({ operation: "previewInstall", ref }),
  install: (input) => invokeMarketplace({ operation: "install", input }),
  listMaterials: (filter = {}) =>
    invokeMarketplace({ operation: "listMaterials", filter }),
  materialDetail: (id) =>
    invokeMarketplace({ operation: "materialDetail", id }),
  installMaterial: (ref) =>
    invokeMarketplace({ operation: "installMaterial", ref })
};

import type { ImageModelsApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const imageModels: ImageModelsApi = {
  getSettings: () =>
    callCommand("imageModels.getSettings", {}, undefined, "cmd_image_settings"),
  saveSettings: (input) =>
    callCommand("imageModels.saveSettings", input, undefined, "cmd_image_save"),
  getUsage: () =>
    callCommand("imageModels.getUsage", {}, undefined, "cmd_image_usage"),
  test: (input) =>
    callCommand("imageModels.test", input, undefined, "cmd_image_test"),
  cancel: (input) =>
    callVoidCommand("imageModels.cancel", input, undefined, "cmd_image_cancel")
};

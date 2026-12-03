import type { LongMaterialPackApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const longMaterialPack: LongMaterialPackApi = {
  inspect: (input) => callCommand("longMaterialPack.inspect", input),
  preview: (input) => callCommand("longMaterialPack.preview", input),
  convert: (input) => callCommand("longMaterialPack.convert", input),
  resolve: (input) => callCommand("longMaterialPack.resolve", input),
  list: (input = {}) => callCommand("longMaterialPack.list", input),
  deleteRecord: (input) =>
    callVoidCommand("longMaterialPack.deleteRecord", input),
  applyGuide: (input) => callCommand("longMaterialPack.applyGuide", input)
};

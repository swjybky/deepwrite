import {
  VirtualDirectorySettingsSchema,
  type VirtualDirectorySettings
} from "@deepwrite/contracts";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { missing, sanitizeFolderName } from "./path-guard";
export class SettingsStore {
  private file: string;
  constructor(configurationPath: string) {
    this.file = join(configurationPath, "config/virtual-directory.json");
  }
  async load() {
    try {
      const settings = VirtualDirectorySettingsSchema.parse(
        JSON.parse(await readFile(this.file, "utf8"))
      );
      const names = new Set<string>();
      for (const { folderName } of settings.mappedBooks) {
        if (
          sanitizeFolderName(folderName, 100) !== folderName ||
          names.has(folderName.toLowerCase())
        )
          throw Error("Invalid mapped folder name.");
        names.add(folderName.toLowerCase());
      }
      return settings;
    } catch (e) {
      if (!missing(e)) throw e;
      return VirtualDirectorySettingsSchema.parse({ version: 2 });
    }
  }
  async save(settings: VirtualDirectorySettings) {
    await writeJsonAtomic(
      this.file,
      VirtualDirectorySettingsSchema.parse(settings)
    );
  }
}

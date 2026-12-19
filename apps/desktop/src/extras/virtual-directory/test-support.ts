import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandEnvelope, CommandResult } from "@deepwrite/contracts";
import { DwPresetStore } from "../../utilities/dw-preset/store";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import { FolderCatalogStore } from "../../utilities/folder-catalog-store";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import { MysteryWorkspaceService } from "../../utilities/mystery-store";
import {
  createExternalControl,
  resolveExternalControlPaths
} from "../external-control";
import {
  testAppState,
  testControlOptions
} from "../external-control/external-control.test-support";
import type { Tool } from "./projection";

export async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dw-vdir-")));
  const userDataPath = join(root, "data"),
    parent = join(root, "workspace");
  const limits = {
    userDataPath,
    configurationPath: join(root, "config"),
    workspaceDirectory: parent,
    installationDirectory: join(root, "app")
  };
  const store = new FolderCatalogStore({ userDataPath });
  const long = new LongWorkspaceService({ userDataPath });
  const mystery = new MysteryWorkspaceService({ userDataPath });
  const teams = new AgentTeamConfigStore(userDataPath);
  const presets = new DwPresetStore({ directory: join(root, "presets") });
  async function execute(command: CommandEnvelope): Promise<unknown> {
    switch (command.type) {
      case "dwPreset.list":
        return presets.list();
      case "dwPreset.get":
        return presets.get(command.payload.id);
      case "dwPreset.save":
        return presets.save(command.payload.preset);
      case "agentTeams.save":
        return teams.save(command.payload);
      case "catalog.index":
        return store.indexSnapshot();
      case "catalog.readWritingContext":
        return store.readWritingContext(command.payload);
      case "catalog.writeWritingContext":
        return store.writeWritingContext(command.payload);
      case "catalog.readDocument":
        return store.readDocument(command.payload);
      case "catalog.saveDocument":
        return store.saveDocument(command.payload);
      case "catalog.saveLibraryEntry":
        return store.saveLibraryEntry(command.payload);
      case "catalog.createLibrary":
        return store.createLibrary({
          ...command.payload,
          parentDirectory: parent
        });
      case "catalog.removeLibraryEntry":
        return store.removeLibraryEntry(command.payload);
      case "externalControl.locateProject":
        return {
          projectDirectory: await store.projectDirectory(
            command.payload.projectId
          )
        };
      case "catalog.unregisterProject":
        return store.unregisterProject(command.payload);
      case "catalog.openProjectAtPath": {
        const { domain, projectDirectory } = command.payload;
        const opened = await (domain === "material"
          ? store.openMaterialProject(projectDirectory)
          : store.openSkillProject(projectDirectory));
        return { domain, id: opened.resource.id, title: opened.resource.title };
      }
      case "catalog.moveLibraryEntry":
        return store.moveLibraryEntry(command.payload);
      case "catalog.updateLibrary":
        return store.updateLibrary(command.payload);
      case "catalog.duplicateProject":
        return store.duplicateProject(command.payload);
      case "catalog.createLibraryEntry":
        return store.createLibraryEntry(command.payload);
      case "catalog.updateBook":
        return store.updateBook(command.payload);
      case "catalog.mutatePlotStructure":
        return store.mutatePlotStructure(command.payload);
      case "catalog.createDraftSection":
        return store.createDraftSection(command.payload);
      case "catalog.deleteDraftSection":
        return store.deleteDraftSection(command.payload);
      case "long.list":
        return long.list();
      case "long.getWorkspaceIndex":
        return long.getWorkspaceIndex(command.payload);
      case "long.updateBindings":
        return long.updateBindings(command.payload);
      case "long.previewOperations":
        return long.previewOperations(command.payload);
      case "long.applyOperations":
        return long.applyOperations(command.payload);
      case "long.readDocument":
        return long.readDocument(command.payload);
      case "long.readAgentsMd":
        return long.readAgentsMd(command.payload);
      case "mystery.list":
        return mystery.list();
      case "mystery.getWorkspaceIndex":
        return mystery.getWorkspaceIndex(command.payload.bookId);
      case "mystery.readDocument":
        return mystery.readDocument(command.payload);
      case "mystery.readAgentsMd":
        return mystery.readAgentsMd(command.payload);
      default:
        throw Error(command.type);
    }
  }
  const route = async (command: CommandEnvelope): Promise<CommandResult> => ({
    requestId: command.id,
    status: "accepted",
    payload: await execute(command)
  });
  const external = createExternalControl({
    ...testControlOptions(
      resolveExternalControlPaths({ homeDirectory: root, packaged: false })
    ),
    sendWindowRequest(requestId, request) {
      if (request.action !== "long_editor_state") throw Error(request.action);
      external.resolveWindowResponse({
        requestId,
        ok: true,
        result: { dirty: false }
      });
    },
    app: testAppState({
      core: route,
      command: route,
      dataDirectory: () => userDataPath,
      agentTeams: () => teams.list(),
      syncBookPreset: (bookId, type, preset) =>
        teams.syncBookPreset(bookId, type, preset)
    })
  });
  const call: Tool = (name, args) =>
    external.call(name, args, { name: "virtual-directory:fs" });
  const bookId = (
    await store.createShortBook({ title: "Rain", genre: "悬疑" }, parent)
  ).resource.id;
  const book = {
    bookId,
    title: "Rain",
    folderName: "Rain",
    bookType: "short" as const
  };
  return {
    root,
    userDataPath,
    limits,
    parent,
    store,
    long,
    mystery,
    external,
    teams,
    presets,
    call,
    book,
    cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 5 })
  };
}

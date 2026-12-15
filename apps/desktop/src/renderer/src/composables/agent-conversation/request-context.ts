import type {
  DeepWriteApi,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import { jsonClone } from "@deepwrite/shared";
import type { WorkspaceDocument } from "../../types/workspace";
import type { WorkspaceContextAttachments } from "./types";
import type { AgentConversationContext } from "./context";
type Context = Pick<
  AgentConversationContext,
  "epoch" | "sessionId" | "options"
>;
type RequestContext =
  { contextSnapshot: WorkspaceRuntimeContext | undefined } | undefined;
export function preparePromptContext(
  ctx: Context,
  api: DeepWriteApi,
  sourceDocument: WorkspaceDocument | null,
  workspaceDocuments: WorkspaceDocument[],
  attachments: WorkspaceContextAttachments,
  contextOverride: WorkspaceRuntimeContext | undefined,
  chat: boolean,
  sendEpoch: number,
  sendSessionId: string
): RequestContext | Promise<RequestContext> {
  const activeDocument = sourceDocument
    ? { ...sourceDocument, path: [...sourceDocument.path] }
    : null;
  const creative =
    activeDocument?.domain === "creation" &&
    (activeDocument.workspaceType === "short" ||
      activeDocument.workspaceType === "script" ||
      activeDocument.workspaceType === "wemedia" ||
      activeDocument.workspaceType === "academic");
  const originalLength = creative ? 0 : (activeDocument?.content.length ?? 0);
  const snapshotContent = creative
    ? ""
    : (activeDocument?.content.slice(0, 20000) ?? "");
  // Chat agents get their context from Main, never from the editor.
  const contextSnapshot: WorkspaceRuntimeContext | undefined = chat
    ? undefined
    : (contextOverride ??
      (activeDocument
        ? {
            activeResource: {
              id: activeDocument.id,
              domain: activeDocument.domain,
              title: activeDocument.title,
              path: [...activeDocument.path],
              ...(activeDocument.format
                ? { format: activeDocument.format }
                : {}),
              source: "live-editor" as const,
              content: snapshotContent,
              ...(originalLength > snapshotContent.length
                ? { truncated: true as const, originalLength }
                : {})
            }
          }
        : undefined));
  if (contextSnapshot && attachments.attachedSkills?.length) {
    contextSnapshot.attachedSkills = attachments.attachedSkills.map(
      (skill) => ({
        ...skill
      })
    );
  }
  if (contextSnapshot && attachments.attachedMaterials?.length) {
    contextSnapshot.attachedMaterials = attachments.attachedMaterials.map(
      (material) => ({
        ...material
      })
    );
  }
  if (!contextOverride && attachments.libraryWorkspace) {
    if (!contextSnapshot) return;
    contextSnapshot.libraryWorkspace = jsonClone(attachments.libraryWorkspace);
  }
  if (
    !contextOverride &&
    contextSnapshot &&
    activeDocument?.workspaceType === "wemedia" &&
    activeDocument.workspaceId
  ) {
    const bookId = activeDocument.workspaceId;
    const activeStageId =
      activeDocument.catalogDocumentId ?? activeDocument.stageId;
    if (ctx.epoch !== sendEpoch || ctx.sessionId.value !== sendSessionId)
      return;
    return api.catalog.readWeMediaWorkspace({ bookId }).then((snapshot) => {
      if (
        ctx.epoch !== sendEpoch ||
        ctx.sessionId.value !== sendSessionId ||
        snapshot.id !== bookId
      )
        return;
      contextSnapshot.wemediaWorkspace = {
        ...snapshot,
        ...(activeStageId && snapshot.stages.some((s) => s.id === activeStageId)
          ? { activeStageId }
          : {})
      };
      return { contextSnapshot };
    });
  }
  if (
    !contextOverride &&
    contextSnapshot &&
    activeDocument &&
    activeDocument.workspaceType === "academic" &&
    activeDocument.workspaceId &&
    activeDocument.workspaceTitle
  ) {
    const academicWorkspaceId = activeDocument.workspaceId;
    const documentSnapshots = workspaceDocuments.map((document) => ({
      ...document
    }));
    const academicBook = attachments.academicBook;
    return (async () => {
      const [
        { buildAcademicWorkspaceContext },
        { loadWritingContextForPrompt }
      ] = await Promise.all([
        import("./academicConversationRuntime"),
        import("./writing-context")
      ]);
      if (ctx.epoch !== sendEpoch || ctx.sessionId.value !== sendSessionId)
        return;
      const agentsMd = await loadWritingContextForPrompt(
        api.catalog,
        academicWorkspaceId,
        "academic",
        ctx.options.onContextWarning
      );
      if (ctx.epoch !== sendEpoch || ctx.sessionId.value !== sendSessionId)
        return;
      const academicContext = buildAcademicWorkspaceContext(
        activeDocument,
        documentSnapshots,
        academicBook,
        agentsMd
      );
      if (academicContext) {
        Object.assign(contextSnapshot, academicContext);
      }
      return { contextSnapshot };
    })();
  }
  if (
    !contextOverride &&
    contextSnapshot &&
    activeDocument &&
    (activeDocument.workspaceType === "short" ||
      activeDocument.workspaceType === "script") &&
    activeDocument.workspaceId &&
    activeDocument.workspaceTitle &&
    activeDocument.stageId
  ) {
    const creativeWorkspaceType = activeDocument.workspaceType;
    const creativeWorkspaceId = activeDocument.workspaceId;
    const documentSnapshots = workspaceDocuments.map((document) => ({
      ...document
    }));
    return (async () => {
      const { buildCreativeWorkspaceContext, loadWritingContextForPrompt } =
        await import("./creative-workspace-context");
      if (ctx.epoch !== sendEpoch || ctx.sessionId.value !== sendSessionId)
        return;
      const creativeContext = buildCreativeWorkspaceContext(
        activeDocument,
        documentSnapshots
      );
      if (creativeContext) {
        const agentsMd = await loadWritingContextForPrompt(
          api.catalog,
          creativeWorkspaceId,
          creativeWorkspaceType,
          ctx.options.onContextWarning
        );
        if (ctx.epoch !== sendEpoch || ctx.sessionId.value !== sendSessionId)
          return;
        const creativeWorkspace =
          creativeContext.scriptWorkspace ?? creativeContext.shortWorkspace;
        if (creativeWorkspace && agentsMd !== undefined)
          creativeWorkspace.agentsMd = agentsMd;
        Object.assign(contextSnapshot, creativeContext);
      }
      return { contextSnapshot };
    })();
  }

  return { contextSnapshot };
}

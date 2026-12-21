import type { WorkspacePaneLayout } from "@deepwrite/contracts";
import type { ComputedRef, InjectionKey } from "vue";

export interface WorkspacePaneLayoutOption {
  readonly value: WorkspacePaneLayout;
  readonly labelKey: "agentFirst" | "editorFirst";
}

export const WORKSPACE_PANE_LAYOUT_OPTIONS: readonly WorkspacePaneLayoutOption[] =
  [
    { value: "agent-editor", labelKey: "agentFirst" },
    { value: "editor-agent", labelKey: "editorFirst" }
  ];

export interface WorkspacePaneLayoutControl {
  readonly layout: ComputedRef<WorkspacePaneLayout>;
  readonly setLayout: (layout: WorkspacePaneLayout) => void;
}

export const workspacePaneLayoutControlKey: InjectionKey<WorkspacePaneLayoutControl> =
  Symbol("workspacePaneLayoutControl");

import type { WorkspacePaneLayout } from "@deepwrite/contracts";
import type { ComputedRef, InjectionKey } from "vue";

export type WorkspacePaneLayoutIconName =
  "layout-agent-editor" | "layout-editor-agent";

export interface WorkspacePaneLayoutOption {
  readonly value: WorkspacePaneLayout;
  readonly labelKey: "agentFirst" | "editorFirst";
  readonly icon: WorkspacePaneLayoutIconName;
}

export const WORKSPACE_PANE_LAYOUT_OPTIONS: readonly [
  WorkspacePaneLayoutOption,
  WorkspacePaneLayoutOption
] = [
  {
    value: "agent-editor",
    labelKey: "agentFirst",
    icon: "layout-agent-editor"
  },
  {
    value: "editor-agent",
    labelKey: "editorFirst",
    icon: "layout-editor-agent"
  }
];

export interface WorkspacePaneLayoutControl {
  readonly layout: ComputedRef<WorkspacePaneLayout>;
  readonly setLayout: (layout: WorkspacePaneLayout) => void;
}

export const workspacePaneLayoutControlKey: InjectionKey<WorkspacePaneLayoutControl> =
  Symbol("workspacePaneLayoutControl");

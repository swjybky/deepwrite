import { shallowRef } from "vue";
import type {
  AgentTeamWorkspaceType,
  LinkedMaterialIdsByKind,
  LinkedResourceEntriesByLibrary,
  LinkedSkillIdsByKind
} from "@deepwrite/contracts";

export type BookLibraryBindingChange =
  | {
      domain: "skill";
      ids: string[];
      linksByKind: LinkedSkillIdsByKind;
      entries?: LinkedResourceEntriesByLibrary | undefined;
    }
  | {
      domain: "material";
      ids: string[];
      linksByKind: LinkedMaterialIdsByKind;
      entries?: LinkedResourceEntriesByLibrary | undefined;
    };

export interface BookBindingsTarget {
  bookId: string;
  title: string;
  workspaceType: AgentTeamWorkspaceType;
  initialSkills?: LinkedSkillIdsByKind | undefined;
  initialMaterials?: LinkedMaterialIdsByKind | undefined;
  initialSkillIds?: readonly string[] | undefined;
  initialMaterialIds?: readonly string[] | undefined;
  initialSkillEntries?: LinkedResourceEntriesByLibrary | undefined;
  initialMaterialEntries?: LinkedResourceEntriesByLibrary | undefined;
  saveLibrary(change: BookLibraryBindingChange): Promise<boolean>;
  close?(): void;
}

export const bookBindingsTarget = shallowRef<BookBindingsTarget | null>(null);

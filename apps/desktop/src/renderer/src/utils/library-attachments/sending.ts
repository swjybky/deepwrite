import type {
  LinkedMaterialIdsByKind,
  LinkedResourceEntriesByLibrary
} from "@deepwrite/contracts/renderer";

/** Writing runs hydrate skills locally; Main supplies a Core material catalog. */
export function withoutMaterialBodies<T extends { domain: string }>(
  documents: readonly T[]
): T[] {
  return documents.filter((document) => document.domain !== "material");
}

export function withoutMaterialBindings<
  T extends
    | {
        bookType?: "short" | "script" | "long" | "wemedia";
        linkedMaterialIdsByKind: LinkedMaterialIdsByKind;
        linkedMaterialEntries?: LinkedResourceEntriesByLibrary | undefined;
      }
    | {
        bookType: "academic";
        linkedMaterialIds: readonly string[];
        linkedMaterialEntries?: LinkedResourceEntriesByLibrary | undefined;
      }
>(book: T): T {
  const copy = { ...book };
  delete copy.linkedMaterialEntries;
  if ("bookType" in copy && copy.bookType === "academic") {
    return {
      ...copy,
      linkedMaterialIds: []
    };
  }
  return {
    ...copy,
    linkedMaterialIdsByKind: {
      character: [],
      gimmick: [],
      plot: [],
      draft: [],
      other: []
    }
  };
}

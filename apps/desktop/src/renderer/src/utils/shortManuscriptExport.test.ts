import { describe, expect, it } from "vitest";
import {
  createCatalogDraftDirectory,
  createDefaultBookPlotStages,
  type ShortBook
} from "@deepwrite/contracts";
import type { EditorDraftState, WorkspaceDocument } from "../types/workspace";
import {
  createShortManuscriptClipboardText,
  createShortManuscriptExportInput
} from "./shortManuscriptExport";

const NOW = "2026-07-23T00:00:00.000Z";

function fixtureBook(): ShortBook {
  const draft = createCatalogDraftDirectory(NOW);
  draft.sections[0]!.body.content = "磁盘导语";
  draft.sections[0]!.characterState.content = "不应导出的人物状态";
  draft.sections[1]!.body.content = "磁盘第一节";
  return {
    id: "book-1",
    title: "雨夜来信",
    bookType: "short",
    genre: "悬疑",
    status: "editing",
    linkedMaterialIdsByKind: {
      character: [],
      gimmick: [],
      plot: [],
      draft: [],
      other: []
    },
    linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
    characterStructure: { format: "text" },
    plotStages: createDefaultBookPlotStages({ allEnabled: true }),
    documents: [],
    draft,
    createdAt: NOW,
    updatedAt: NOW
  };
}

describe("short manuscript export projection", () => {
  it("keeps intro and section order, uses live body drafts, and excludes character state", () => {
    const book = fixtureBook();
    const documents: WorkspaceDocument[] = book.draft.sections.flatMap(
      (section, order) => [
        {
          id: `body-${order}`,
          domain: "creation",
          title: section.title,
          eyebrow: "短篇 · 小节正文",
          path: [book.title, "正文", section.title],
          content: section.body.content,
          workspaceId: book.id,
          workspaceType: "short",
          stageId: "draft",
          expertSectionId: section.id,
          expertSectionOrder: order,
          draftFileKind: "body",
          catalogDocumentId: section.body.id
        },
        {
          id: `state-${order}`,
          domain: "creation",
          title: section.characterState.title,
          eyebrow: "短篇 · 人物状态",
          path: [book.title, "正文", section.title, "人物状态"],
          content: section.characterState.content,
          workspaceId: book.id,
          workspaceType: "short",
          stageId: "draft",
          draftFileKind: "character-state",
          catalogDocumentId: section.characterState.id
        }
      ]
    );
    const editorDrafts: Record<string, EditorDraftState> = {
      "body-1": {
        title: "第一节 · 新标题",
        content: "编辑器中的最新第一节",
        dirty: true
      }
    };

    const result = createShortManuscriptExportInput(
      book,
      documents,
      editorDrafts,
      "docx"
    );

    expect(result).toEqual({
      book: { projectType: "short", projectId: "book-1" },
      title: "雨夜来信",
      format: "docx",
      sections: [
        { title: "导语", content: "磁盘导语" },
        { title: "第一节 · 新标题", content: "编辑器中的最新第一节" }
      ]
    });
    expect(JSON.stringify(result)).not.toContain("不应导出的人物状态");
  });

  it("creates clipboard text in the same title and section order without a BOM", () => {
    const text = createShortManuscriptClipboardText({
      book: { projectType: "short", projectId: "book-1" },
      title: "雨夜来信",
      format: "txt",
      sections: [
        { title: "导语", content: "开场\r\n第二行" },
        { title: "第一节", content: "  正文  " }
      ]
    });

    expect(text).toBe(
      "《雨夜来信》\n\n导语\n\n开场\n第二行\n\n第一节\n\n正文\n"
    );
    expect(text.startsWith("\ufeff")).toBe(false);
  });

  it("attaches short bodyTextFormat only for short books", () => {
    const shortBook = fixtureBook();
    const shortInput = createShortManuscriptExportInput(
      shortBook,
      [],
      {},
      "txt",
      "flush-compact"
    );
    expect(shortInput.bodyTextFormat).toBe("flush-compact");

    const scriptBook = { ...shortBook, bookType: "script" as const };
    const scriptInput = createShortManuscriptExportInput(
      scriptBook,
      [],
      {},
      "txt",
      "flush-compact"
    );
    expect(scriptInput.bodyTextFormat).toBeUndefined();
  });

  it.each([
    [
      "flush-compact",
      "雨落下来。\n门外有人。",
      "她打开了门。\n风吹进来。",
      "《雨夜来信》\n\n导语\n雨落下来。\n门外有人。\n\n第一节\n她打开了门。\n风吹进来。\n"
    ],
    [
      "flush-spaced",
      "雨落下来。\n\n门外有人。",
      "她打开了门。\n\n风吹进来。",
      "《雨夜来信》\n\n导语\n\n雨落下来。\n\n门外有人。\n\n第一节\n\n她打开了门。\n\n风吹进来。\n"
    ],
    [
      "indent-compact",
      "　　雨落下来。\n　　门外有人。",
      "　　她打开了门。\n　　风吹进来。",
      "《雨夜来信》\n\n导语\n雨落下来。\n　　门外有人。\n\n第一节\n她打开了门。\n　　风吹进来。\n"
    ],
    [
      "indent-spaced",
      "　　雨落下来。\n\n　　门外有人。",
      "　　她打开了门。\n\n　　风吹进来。",
      "《雨夜来信》\n\n导语\n\n雨落下来。\n\n　　门外有人。\n\n第一节\n\n她打开了门。\n\n　　风吹进来。\n"
    ]
  ] as const)(
    "formats clipboard heading spacing for short %s",
    (bodyTextFormat, introContent, firstContent, expected) => {
      const text = createShortManuscriptClipboardText({
        book: { projectType: "short", projectId: "book-1" },
        title: "雨夜来信",
        format: "txt",
        bodyTextFormat,
        sections: [
          { title: "导语", content: introContent },
          { title: "第一节", content: firstContent }
        ]
      });
      expect(text).toBe(expected);
    }
  );

  it("handles empty section bodies in compact short clipboard export and leaves scripts unchanged", () => {
    expect(
      createShortManuscriptClipboardText({
        book: { projectType: "short", projectId: "book-1" },
        title: "雨夜来信",
        format: "txt",
        bodyTextFormat: "indent-compact",
        sections: [
          { title: "导语", content: "  " },
          { title: "第一节", content: "正文" }
        ]
      })
    ).toBe("《雨夜来信》\n\n导语\n\n第一节\n正文\n");

    expect(
      createShortManuscriptClipboardText({
        book: { projectType: "script", projectId: "script-1" },
        title: "雨夜剧本",
        format: "txt",
        bodyTextFormat: "flush-compact",
        sections: [{ title: "第一集", content: "场景一。" }]
      })
    ).toBe("《雨夜剧本》\n\n第一集\n\n场景一。\n");
  });
});

import {
  applyLongWorkspaceOperations,
  previewLongWorkspaceOperations
} from "@deepwrite/contracts";
import {
  Check,
  describe,
  documentExecutor,
  expect,
  it,
  longTools,
  resultText,
  toolByName,
  twoWrittenChaptersIndex
} from "./long-agent-tools.test-support";

async function rename(
  titles: { id: string; title: string }[],
  id = "volume_one"
) {
  const index = twoWrittenChaptersIndex();
  const edit = toolByName(
    longTools({ executor: documentExecutor(index), index }),
    "edit"
  );
  const params = { id, meta: { chapter_titles: titles } };
  expect(Check(edit.parameters, params)).toBe(true);
  return { index, result: await edit.execute("rename", params) };
}

async function savedTitles(titles: { id: string; title: string }[]) {
  const { index, result } = await rename(titles);
  if (result.details?.kind !== "long-mutation-proposal")
    throw new Error("Expected a mutation proposal");
  const { batch } = result.details;
  const { snapshot } = applyLongWorkspaceOperations(index, {
    ...batch,
    expectedImpact: previewLongWorkspaceOperations(index, batch).confirmation
  });
  expect(snapshot.chapters).toEqual(index.chapters);
  return Object.fromEntries(
    snapshot.plot.chapterCards.map(({ id, title }) => [id, title])
  );
}

describe("volume chapter_titles metadata", () => {
  it("renames several chapters with one proposal", async () => {
    expect(
      await savedTitles([
        { id: "chapter_one", title: "第1章" },
        { id: "chapter_two", title: "第2章" }
      ])
    ).toEqual({ chapter_one: "第1章", chapter_two: "第2章" });
  });

  it("lets a chapter take over the title the next one gives up", async () => {
    expect(
      await savedTitles([
        { id: "chapter_one", title: "第二章" },
        { id: "chapter_two", title: "第三章" }
      ])
    ).toEqual({ chapter_one: "第二章", chapter_two: "第三章" });
  });

  it("keeps the old and new titles on the review", async () => {
    const { result } = await rename([
      { id: "chapter_two", title: "第2章" },
      { id: "chapter_one", title: "第1章" }
    ]);
    expect(result.details).toMatchObject({
      review: {
        content: { beforeText: "第一章\n第二章", afterText: "第1章\n第2章" }
      }
    });
  });

  it("forms no proposal when every title already matches", async () => {
    const { result } = await rename([{ id: "chapter_one", title: "第一章" }]);
    expect(result.details?.kind).toBe("none");
    expect(resultText(result)).toContain("无需修改");
  });

  it("names the chapters and titles it cannot use", async () => {
    await expect(
      rename([{ id: "chapter_missing", title: "第1章" }])
    ).rejects.toThrow("chapter_missing");
    await expect(
      rename([
        { id: "chapter_one", title: "第二章" },
        { id: "chapter_two", title: "第一章" }
      ])
    ).rejects.toThrow("已被占用");
    await expect(
      rename([{ id: "chapter_one", title: "第1章" }], "arc_main")
    ).rejects.toThrow();
  });
});

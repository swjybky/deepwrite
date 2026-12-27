import { describe, expect, it, vi } from "vitest";
import type { ManualRevisionsApi } from "@deepwrite/contracts/renderer";
import {
  appendExperienceToBook,
  loadPublishedExperience,
  readManualRevisionShareFile,
  shareManualRevisions
} from "./manualRevisionTransfer";

const source = { workspace: "short", bookId: "source" } as const;
const target = { workspace: "long", bookId: "target" } as const;
const content = {
  sourceTitle: "甲",
  heading: "来自《甲》",
  experience: "规则",
  recordIds: ["mr_0001"]
};

function memoryApi() {
  let text = "本书";
  const writeExperience = vi.fn(async (input: { content: string }) => {
    text = input.content;
  });
  const importRecords = vi.fn(async () => ({
    added: 0,
    skipped: 1,
    invalid: 0
  }));
  const api = {
    readExperience: async () => ({ content: text, updatedAt: "v1" }),
    writeExperience,
    importRecords
  } as unknown as ManualRevisionsApi;
  return { api, writeExperience, importRecords, text: () => text };
}

describe("sharing to a book", () => {
  it("only appends and does nothing the second time", async () => {
    const f = memoryApi();
    const first = await shareManualRevisions(f.api, source, target, content);
    expect(first.changed).toBe(true);
    expect(f.text()).toBe("本书\n\n# 来自《甲》\n\n规则\n");
    const again = await shareManualRevisions(f.api, source, target, content);
    expect(again.changed).toBe(false);
    expect(f.writeExperience).toHaveBeenCalledOnce();
  });
  it("leaves the experience alone when the records are refused", async () => {
    const f = memoryApi();
    f.importRecords.mockRejectedValueOnce(new Error("full"));
    await expect(
      shareManualRevisions(f.api, source, target, content)
    ).rejects.toThrow("full");
    expect(f.writeExperience).not.toHaveBeenCalled();
  });
});

describe("loading plaza experience into a book", () => {
  const records = [{ id: "mr_0001" }] as never;
  const published = {
    title: "甲",
    heading: "来自《甲》",
    experience: "规则",
    records
  };

  it("brings only the parts asked for and reports a repeat", async () => {
    const f = memoryApi();
    f.importRecords.mockResolvedValueOnce({ added: 1, skipped: 0, invalid: 0 });
    expect(
      await loadPublishedExperience(f.api, target, {
        ...published,
        experience: null
      })
    ).toBe(true);
    expect(f.text()).toBe("本书");
    expect(
      await loadPublishedExperience(f.api, target, {
        ...published,
        records: null
      })
    ).toBe(true);
    expect(f.importRecords).toHaveBeenCalledOnce();
    expect(await loadPublishedExperience(f.api, target, published)).toBe(false);
  });
  it("writes nothing when the records do not fit", async () => {
    const f = memoryApi();
    f.importRecords.mockRejectedValueOnce(new Error("full"));
    await expect(
      loadPublishedExperience(f.api, target, published)
    ).rejects.toThrow("full");
    expect(f.text()).toBe("本书");
  });

  const conflict = Object.assign(new Error("changed"), {
    code: "manual_revisions.experience_conflict"
  });
  const append = (api: ManualRevisionsApi) =>
    appendExperienceToBook(api, target, "规则", "来自《甲》");

  it("keeps a concurrent change and tries once more", async () => {
    const f = memoryApi();
    f.writeExperience.mockRejectedValueOnce(conflict);
    expect(await append(f.api)).toBe(true);
    expect(f.text()).toBe("本书\n\n# 来自《甲》\n\n规则\n");
    expect(await append(f.api)).toBe(false);
  });
  it("gives up after a second conflict or any other failure", async () => {
    const f = memoryApi();
    f.writeExperience
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict);
    await expect(append(f.api)).rejects.toBe(conflict);
    f.writeExperience.mockClear();
    f.writeExperience.mockRejectedValueOnce(new Error("disk"));
    await expect(append(f.api)).rejects.toThrow("disk");
    expect(f.writeExperience).toHaveBeenCalledOnce();
  });
});

describe("reading a shared file", () => {
  it("takes the title from the file name", async () => {
    expect(
      await readManualRevisionShareFile(
        new File(["规则"], "雨夜 · 沉淀经验.md")
      )
    ).toEqual({ title: "雨夜", experience: "规则", records: [] });
  });
  it("refuses empty, binary and oversized files", async () => {
    for (const file of [
      new File([], "a.md"),
      new File([" \n"], "a.md"),
      new File([new Uint8Array([0xff, 0xfe, 0x00])], "a.md"),
      new File(["a\0b"], "a.md"),
      new File([new Uint8Array(5 * 1024 * 1024 + 1).fill(97)], "a.md")
    ])
      expect(await readManualRevisionShareFile(file)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  loadSidebarTreeDisclosure,
  parseSidebarTreeDisclosure,
  saveSidebarTreeDisclosure,
  SIDEBAR_TREE_DISCLOSURE_STORAGE_KEY,
  type SidebarTreeDisclosureStorage
} from "./sidebarTreeDisclosure";

function createMemoryStorage(
  initial: Record<string, string> = {}
): SidebarTreeDisclosureStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    }
  };
}

describe("sidebarTreeDisclosure", () => {
  it("parses valid boolean entries and ignores malformed keys or values", () => {
    expect(parseSidebarTreeDisclosure(null)).toEqual({});
    expect(parseSidebarTreeDisclosure("not-json")).toEqual({});
    expect(parseSidebarTreeDisclosure("[]")).toEqual({});
    expect(
      parseSidebarTreeDisclosure(
        JSON.stringify({
          creation: false,
          skill: true,
          "   ": false,
          "bad-num": 1,
          "bad-str": "true",
          "bad-null": null
        })
      )
    ).toEqual({
      creation: false,
      skill: true
    });
  });

  it("round-trips disclosure state through storage", () => {
    const storage = createMemoryStorage();
    expect(
      saveSidebarTreeDisclosure(storage, {
        creation: false,
        "book-1": true
      })
    ).toBe(true);
    expect(storage.data[SIDEBAR_TREE_DISCLOSURE_STORAGE_KEY]).toBe(
      JSON.stringify({ creation: false, "book-1": true })
    );
    expect(loadSidebarTreeDisclosure(storage)).toEqual({
      creation: false,
      "book-1": true
    });
  });

  it("fails safely when storage is unavailable or throws", () => {
    const broken: SidebarTreeDisclosureStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      }
    };
    expect(loadSidebarTreeDisclosure(undefined)).toEqual({});
    expect(loadSidebarTreeDisclosure(broken)).toEqual({});
    expect(saveSidebarTreeDisclosure(undefined, { creation: false })).toBe(
      false
    );
    expect(saveSidebarTreeDisclosure(broken, { creation: false })).toBe(false);
  });
});

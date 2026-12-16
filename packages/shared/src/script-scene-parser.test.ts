import { it, expect } from "vitest";
import {
  parseScriptScenes,
  formatScriptPreparseSummary
} from "./script-scene-parser";
it("parses bilingual scene headers, repeated cues and episode-local transitions", () => {
  const parsed = parseScriptScenes([
    {
      episodeId: "e1",
      title: "一",
      body: "前记\n1．内景 沈宅 — 夜\n△ 电话：响了\n甲（小声）：好\n乙：嗯\n甲：走\n2、外景 港口 – 晨\n乙：好\n甲：好\n3.内外景 沈宅 - 日"
    },
    {
      episodeId: "e2",
      title: "二",
      body: "1. int. Dock - day\r\nALICE\nHi.\nBOB (VO): Hello\n2. EXT. PARK - night\n3. INT./EXT. DOCK - dawn"
    },
    { episodeId: "e3", title: "三", body: "INT. Missing number - day" }
  ]);
  expect(parsed.episodeSceneCounts).toEqual({ e1: 3, e2: 3, e3: 0 });
  expect(parsed.scenes.map((s) => s.settingType)).toEqual([
    "interior",
    "exterior",
    "set_hub",
    "interior",
    "exterior",
    "set_hub"
  ]);
  expect(parsed.scenes[5]).toMatchObject({
    normalizedLocation: "dock",
    timeOfDay: "dawn",
    rawLocation: "DOCK"
  });
  expect(parsed.locations.find((l) => l.label === "Dock")).toMatchObject({
    sceneCount: 2,
    episodes: ["e2"],
    category: "set_hub"
  });
  expect(parsed.adjacentTransitions).toHaveLength(4);
  expect(parsed.characterCooccurrences).toHaveLength(2);
  expect(parsed.characterCooccurrences[0]).toMatchObject({
    count: 2,
    episodes: ["e1"]
  });
  expect(parsed.characterCooccurrences[1]).toMatchObject({
    charA: "ALICE",
    charB: "BOB"
  });
  expect(formatScriptPreparseSummary(parsed, "zh-CN")).toContain("沈宅 → 港口");
  expect(formatScriptPreparseSummary(parsed, "en-US")).toContain(
    "ALICE + BOB ×1"
  );
});

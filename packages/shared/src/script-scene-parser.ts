export interface ScriptEpisode {
  episodeId: string;
  title: string;
  body: string;
}
type Setting = "interior" | "exterior" | "set_hub";
export interface ScriptScene {
  episodeId: string;
  sceneNumber: number;
  settingType: Setting;
  rawLocation: string;
  normalizedLocation: string;
  timeOfDay: string;
  charactersPresent: string[];
}
interface Location {
  normalizedLocation: string;
  label: string;
  category: Setting;
  episodes: string[];
  sceneCount: number;
}
interface Frequency {
  count: number;
  episodes: string[];
}
type Transition = Frequency & { fromLocation: string; toLocation: string };
type Pair = Frequency & { charA: string; charB: string };
export interface ScriptPreparseResult {
  scenes: ScriptScene[];
  locations: Location[];
  adjacentTransitions: Transition[];
  characterCooccurrences: Pair[];
  episodeSceneCounts: Record<string, number>;
}
// The combined English alternative must be tried before INT. consumes its prefix.
const heading =
  /^\s*(\d+)[.．、]\s*(内景|外景|内外景|INT\.\/EXT\.|INT\.|EXT\.)\s*(.+?)\s*[-–—]\s*(.+)$/iu;
function speaker(line: string) {
  if (!line || line.startsWith("△")) return;
  const match =
    /^([\p{L}\d·.' -]{1,40}?)(?:\s*[（(][^）)]*[）)])*\s*[:：]/u.exec(line);
  const name =
    match?.[1] ??
    /^[A-Z][A-Z .'\d-]{1,39}(?=\s*(?:\([^)]*\))?$)/u.exec(line)?.[0] ??
    /^([\p{Script=Han}·]{1,10})(?:（[^）]+）|\([^)]+\))$/u.exec(line)?.[1];
  return name?.replace(/\s+(?:V\.?O\.?|O\.?S\.?)$/iu, "").trim();
}
function record<T extends Frequency>(
  table: Map<string, T>,
  key: string,
  episode: string,
  entry: T
) {
  const value = table.get(key) ?? entry;
  value.count++;
  if (!value.episodes.includes(episode)) value.episodes.push(episode);
  table.set(key, value);
}
export function parseScriptScenes(
  episodes: readonly ScriptEpisode[]
): ScriptPreparseResult {
  const scenes: ScriptScene[] = [],
    locations = new Map<string, Location>(),
    transitions = new Map<string, Transition>(),
    pairs = new Map<string, Pair>();
  const counts = new Map<string, number>();
  for (const { episodeId, body } of episodes) {
    let current: ScriptScene | undefined;
    let total = 0;
    for (const raw of body.split(/\r\n?|\n/u)) {
      const line = raw.trim();
      const match = heading.exec(line);
      if (!match) {
        if (!current) continue;
        const name = speaker(line);
        if (name && !current.charactersPresent.includes(name))
          current.charactersPresent.push(name);
        continue;
      }
      const rawLocation = match[3]!.trim(),
        timeOfDay = match[4]!.trim();
      if (!rawLocation || !timeOfDay) continue;
      const normalizedLocation = rawLocation
        .normalize("NFKC")
        .replace(/\s+/gu, " ")
        .toLowerCase();
      const kind = match[2]!.toUpperCase();
      const settingType =
        kind === "内景" || kind === "INT."
          ? "interior"
          : kind === "外景" || kind === "EXT."
            ? "exterior"
            : "set_hub";
      if (current && current.normalizedLocation !== normalizedLocation) {
        const fromLocation = current.normalizedLocation,
          toLocation = normalizedLocation;
        record(
          transitions,
          JSON.stringify([fromLocation, toLocation]),
          episodeId,
          { fromLocation, toLocation, count: 0, episodes: [] }
        );
      }
      current = {
        episodeId,
        sceneNumber: Number(match[1]),
        settingType,
        rawLocation,
        normalizedLocation,
        timeOfDay,
        charactersPresent: []
      };
      scenes.push(current);
      total++;
      const location: Location = locations.get(normalizedLocation) ?? {
        normalizedLocation,
        label: rawLocation,
        category: settingType,
        episodes: [],
        sceneCount: 0
      };
      if (location.category !== settingType) location.category = "set_hub";
      location.sceneCount++;
      if (!location.episodes.includes(episodeId))
        location.episodes.push(episodeId);
      locations.set(normalizedLocation, location);
    }
    counts.set(episodeId, total);
  }
  for (const scene of scenes) {
    const names = [...scene.charactersPresent].sort();
    names.forEach((charA, index) => {
      for (const charB of names.slice(index + 1)) {
        record(pairs, JSON.stringify([charA, charB]), scene.episodeId, {
          charA,
          charB,
          count: 0,
          episodes: []
        });
      }
    });
  }
  return {
    scenes,
    locations: [...locations.values()],
    adjacentTransitions: [...transitions.values()],
    characterCooccurrences: [...pairs.values()],
    episodeSceneCounts: Object.fromEntries(counts)
  };
}
export function formatScriptPreparseSummary(
  parsed: ScriptPreparseResult,
  locale: "zh-CN" | "en-US"
) {
  const zh = locale === "zh-CN";
  const categories = { interior: "内景", exterior: "外景", set_hub: "内外景" };
  return [
    (zh ? "分集场次" : "Scenes per episode") +
      " " +
      Object.entries(parsed.episodeSceneCounts)
        .map(([id, n]) => id + "×" + n)
        .join(", "),
    zh ? "场景" : "Locations",
    ...parsed.locations.map(
      (l) =>
        l.label +
        " (" +
        (zh ? categories[l.category] : l.category) +
        ") ×" +
        l.sceneCount +
        " [" +
        l.episodes.join(",") +
        "]"
    ),
    zh ? "转场" : "Transitions",
    ...parsed.adjacentTransitions.map(
      (t) =>
        t.fromLocation +
        " → " +
        t.toLocation +
        " ×" +
        t.count +
        " [" +
        t.episodes.join(",") +
        "]"
    ),
    zh ? "角色共现" : "Character co-occurrences",
    ...parsed.characterCooccurrences.map(
      (p) =>
        p.charA +
        " + " +
        p.charB +
        " ×" +
        p.count +
        " [" +
        p.episodes.join(",") +
        "]"
    )
  ].join("\n");
}

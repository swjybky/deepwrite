import {
  AGENT_TEAM_PROFILE_NAME_MAX_LENGTH,
  DW_PRESET_LIMITS,
  agentSyncItem,
  parseAgentSyncItem,
  syncKey,
  type SyncItem,
  type SyncMetadata
} from "@deepwrite/contracts";

type Baseline = SyncMetadata["baselines"][string];

function renamed(item: SyncItem, name: string): SyncItem {
  if (name === item.title) return item;
  const parsed = parseAgentSyncItem(item);
  if (parsed.kind !== "agent-team" && parsed.kind !== "dw-preset") return item;
  return agentSyncItem(parsed.kind, item.id, name, { ...parsed.value, name });
}

// A revision carries the shared name. Its baseline item is the actual local
// snapshot, which can have a suffix. Only explicit user renames travel back.
export function sharedAgentItem(item: SyncItem | null, baseline?: Baseline) {
  if (
    !item ||
    (item.kind !== "agent-team" && item.kind !== "dw-preset") ||
    item.title !== baseline?.item?.title
  )
    return item;
  return renamed(item, baseline.revision.title);
}

export function sharedAgentBaseline(baseline: Baseline): Baseline {
  const item = sharedAgentItem(baseline.item, baseline);
  return item === baseline.item ? baseline : { ...baseline, item };
}

export function localAgentItem(
  item: SyncItem | null,
  baseline: Baseline | undefined,
  local: ReadonlyMap<string, SyncItem>,
  accepted: SyncMetadata["baselines"],
  reservedTeamNames: readonly string[] = []
) {
  if (!item || (item.kind !== "agent-team" && item.kind !== "dw-preset"))
    return item;
  const key = syncKey(item);
  if (local.get(key)?.title === item.title) return item;
  const preferred =
    baseline?.item && baseline.revision.title === item.title
      ? baseline.item.title
      : item.title;
  if (local.get(key)?.title === preferred) return renamed(item, preferred);
  const team = item.kind === "agent-team";
  const normalize = (name: string) => (team ? name.toLocaleLowerCase() : name);
  const occupied = new Set(team ? reservedTeamNames.map(normalize) : []);
  const reserve = (other: SyncItem | null) => {
    if (other?.kind === item.kind && other.id !== item.id)
      occupied.add(normalize(other.title));
  };
  for (const [id, entry] of local) if (!accepted[id]) reserve(entry);
  for (const entry of Object.values(accepted)) reserve(entry.item);
  if (!occupied.has(normalize(preferred))) return renamed(item, preferred);
  const limit = team
    ? AGENT_TEAM_PROFILE_NAME_MAX_LENGTH
    : DW_PRESET_LIMITS.nameCharacters;
  for (let index = 2; ; index++) {
    const suffix = team ? ` (${index})` : `（${index}）`;
    const base = item.title
      .slice(0, limit - suffix.length)
      .replace(/[\uD800-\uDBFF]$/u, "")
      .trimEnd();
    const name = base + suffix;
    if (!occupied.has(normalize(name))) return renamed(item, name);
  }
}

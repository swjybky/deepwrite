import {
  agentSyncItem,
  SyncItemValidationError,
  isAgentSyncItem,
  isAgentSyncKey,
  isBuiltinAgentTeamId,
  parseAgentSyncItem,
  sameSyncContent,
  syncKey,
  type AgentTeamBookBindings,
  type AgentTeamBookBindingInput,
  type AgentTeamCatalogSnapshot,
  type AgentTeamProfile,
  type SyncItem,
  type SyncWorkspacePort
} from "@deepwrite/contracts";
import {
  createAgentTeamProfile,
  defaultAgentTeamId
} from "../../main/agent-team-profile-factory";

const sharedTypes = ["short", "script", "long", "wemedia"] as const;
type SharedType = (typeof sharedTypes)[number];
interface TeamSyncPort {
  list(): Promise<AgentTeamCatalogSnapshot>;
  applySyncedTeam(
    key: string,
    expected: SyncItem | null,
    next: SyncItem | null
  ): Promise<void>;
  setBookBinding(
    input: AgentTeamBookBindingInput
  ): Promise<AgentTeamCatalogSnapshot>;
}

function teamItem(team: AgentTeamProfile) {
  const { isBuiltin: _builtin, marketplaceSource: _source, ...profile } = team;
  return agentSyncItem("agent-team", team.id, team.name, profile);
}

/** Only an original seed has a known common version before the first sync. */
export function initialTeamItem(item: SyncItem | null): SyncItem | null {
  if (item?.kind !== "agent-team") return null;
  const type = sharedTypes.find((type) => item.id === defaultAgentTeamId(type));
  return type ? teamItem(createAgentTeamProfile(type)) : null;
}

function defaultItem(workspaceType: SharedType, teamId: string) {
  return agentSyncItem("team-default", workspaceType, workspaceType, {
    workspaceType,
    teamId
  });
}

function bookType(item: SyncItem): SharedType | undefined {
  if (item.kind === "long-book") return "long";
  if (item.kind !== "book") return;
  const manifest: unknown = JSON.parse(item.files["deepwrite.json"] ?? "null");
  if (
    manifest &&
    typeof manifest === "object" &&
    "bookType" in manifest &&
    (manifest.bookType === "short" ||
      manifest.bookType === "script" ||
      manifest.bookType === "wemedia")
  )
    return manifest.bookType;
  return undefined;
}

function assertTarget(
  key: string,
  expected: SyncItem | null,
  next: SyncItem | null
) {
  const item = next ?? expected;
  if (
    !item ||
    [expected, next].some((entry) => entry && syncKey(entry) !== key)
  )
    throw new Error("同步目标不一致。");
  return item;
}

/** Called under the configuration lock, before validating and atomically writing the catalog. */
export function updateSyncedTeam(
  snapshot: AgentTeamCatalogSnapshot,
  bindings: AgentTeamBookBindings,
  key: string,
  expected: SyncItem | null,
  next: SyncItem | null
) {
  const item = assertTarget(key, expected, next);
  const parsed = parseAgentSyncItem(item);
  const changed = () => new Error("本地团队配置已变更，请重新同步。");
  if (parsed.kind === "team-default") {
    const { workspaceType, teamId } = parsed.value;
    const previous = snapshot.enabledTeamIds[workspaceType];
    if (
      !sameSyncContent(
        previous ? defaultItem(workspaceType, previous) : null,
        expected
      )
    )
      throw changed();
    if (next) {
      if (
        !snapshot.teams.some(
          (team) => team.id === teamId && team.workspaceType === workspaceType
        )
      )
        throw new Error("请先同步对应类型的团队。");
      snapshot.enabledTeamIds[workspaceType] = teamId;
    } else delete snapshot.enabledTeamIds[workspaceType];
    return;
  }
  if (parsed.kind !== "agent-team") throw new Error("同步目标不一致。");
  const team = parsed.value;
  const previous = snapshot.teams.find((entry) => entry.id === team.id);
  if (
    previous?.isBuiltin ||
    (previous && previous.workspaceType !== team.workspaceType) ||
    !sameSyncContent(previous ? teamItem(previous) : null, expected)
  )
    throw changed();
  if (!next) {
    if (
      Object.values(snapshot.enabledTeamIds).includes(team.id) ||
      Object.values(bindings).some((ids) => ids.includes(team.id))
    )
      throw new Error("团队仍在使用中，请先同步默认团队和作品绑定。");
    snapshot.teams = snapshot.teams.filter((entry) => entry.id !== team.id);
    return;
  }
  if (
    snapshot.teams.some(
      (entry) =>
        entry.id !== team.id &&
        (entry.id.toLowerCase() === team.id.toLowerCase() ||
          entry.name.toLocaleLowerCase() === team.name.toLocaleLowerCase())
    )
  )
    throw new SyncItemValidationError(
      [],
      "本地已有同名或同标识团队，请先处理后重新同步。"
    );
  if (previous) {
    if (previous.marketplaceSource)
      team.marketplaceSource = previous.marketplaceSource;
    snapshot.teams[snapshot.teams.indexOf(previous)] = team;
  } else snapshot.teams.push(team);
}

export function withAgentTeamSync(
  projects: SyncWorkspacePort,
  teams: TeamSyncPort,
  busy: () => boolean
): SyncWorkspacePort {
  const books = new Map<string, SharedType>();
  function remember(item: SyncItem) {
    const type = bookType(item);
    if (type) books.set(item.id, type);
    return type;
  }
  return {
    ...projects,
    supportsItem: (item) =>
      isAgentSyncItem(item) || (projects.supportsItem?.(item) ?? true),
    async validate(item) {
      if (isAgentSyncItem(item)) parseAgentSyncItem(item);
      else await projects.validate(item);
    },
    async list() {
      const inventory = await projects.list();
      books.clear();
      const items: SyncItem[] = [];
      const reservedTeamNames: string[] = [];
      const issues = [...inventory.issues];
      try {
        const catalog = await teams.list();
        for (const team of catalog.teams) {
          if (
            team.isBuiltin ||
            isBuiltinAgentTeamId(team.id) ||
            team.workspaceType === "academic" ||
            team.workspaceType === "mystery"
          ) {
            reservedTeamNames.push(team.name);
            continue;
          }
          items.push(teamItem(team));
        }
        for (const type of sharedTypes) {
          const id = catalog.enabledTeamIds[type];
          if (id) items.push(defaultItem(type, id));
        }
        for (const item of inventory.items) {
          const type = remember(item);
          const ids = catalog.bookBindings?.[item.id];
          if (type && ids?.length)
            items.push(
              agentSyncItem("team-binding", item.id, item.title, {
                workspaceType: type,
                teamIds: ids
              })
            );
        }
        for (const issue of inventory.issues) {
          if (/^(long-)?book:/.test(issue.key))
            issues.push({
              ...issue,
              key: issue.key.replace(/^(long-)?book:/, "team-binding:")
            });
        }
        return {
          items: [...inventory.items, ...items],
          reservedTeamNames,
          issues
        };
      } catch {
        for (const kind of ["agent-team", "team-default", "team-binding"])
          issues.push({
            key: kind + ":*",
            title: "智能体团队",
            message: "无法读取团队或作品绑定，已跳过相关同步。"
          });
        return { items: inventory.items, issues };
      }
    },
    async apply(key, expected, next) {
      if (!isAgentSyncKey(key) || key.startsWith("dw-preset:")) {
        await projects.apply(key, expected, next);
        if (next) remember(next);
        else if (expected && bookType(expected)) books.delete(expected.id);
        return;
      }
      if (busy()) throw new Error("作品正在生成或保存，请完成后再同步。");
      const item = assertTarget(key, expected, next);
      if (item.kind !== "team-binding")
        return teams.applySyncedTeam(key, expected, next);
      const before = expected ? parseAgentSyncItem(expected) : null;
      const after = next ? parseAgentSyncItem(next) : null;
      if (
        (before && before.kind !== "team-binding") ||
        (after && after.kind !== "team-binding")
      )
        throw new Error("同步目标不一致。");
      const workspaceType =
        after?.value.workspaceType ?? before?.value.workspaceType;
      if (!workspaceType || (after && books.get(item.id) !== workspaceType))
        throw new Error("缺少对应类型的作品，请先同步作品。");
      await teams.setBookBinding({
        workspaceType,
        bookId: item.id,
        teamIds: after?.value.teamIds ?? [],
        expectedTeamIds: before?.value.teamIds ?? []
      });
    }
  };
}

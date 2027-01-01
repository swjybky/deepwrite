import { describe, expect, it, vi } from "vitest";
import type { PlazaMyPublication } from "@deepwrite/contracts";
import { signedInTestAccount } from "./testAccount.test-support";
import { usePublications, type PublicationsApi } from "./usePublications";

const publication = (kind: PlazaMyPublication["kind"], id: string) =>
  ({ kind, id, enabled: true, status: "published" }) as PlazaMyPublication;

function harness(items: PlazaMyPublication[]) {
  const change = async ({ enabled }: { enabled: boolean }) => ({
    enabled,
    status: "published",
    version: 1,
    updatedAt: ""
  });
  const own = () => ({
    setEnabled: vi.fn(change),
    delete: vi.fn(async (_input: unknown) => undefined)
  });
  const marketplace = own();
  const agentTeamMarketplace = own();
  const plaza = {
    ...own(),
    publications: vi.fn(async ({ page = 1 }: { page?: number }) => ({
      items: page === 1 ? items : [],
      page,
      total: items.length,
      totalPages: 1
    }))
  };
  const controller = usePublications({
    api: () =>
      ({
        marketplace,
        agentTeamMarketplace,
        plaza
      }) as unknown as PublicationsApi,
    account: signedInTestAccount()
  });
  return { controller, marketplace, agentTeamMarketplace, plaza };
}

describe("my publications", () => {
  it("sends each change to the plaza the item belongs to", async () => {
    const items = [
      publication("skill_group", "group"),
      publication("agent_team", "team"),
      publication("writing_sample", "sample")
    ];
    const { controller, marketplace, agentTeamMarketplace, plaza } =
      harness(items);
    await controller.load(1);
    for (const item of [...controller.list.items])
      await controller.setEnabled(item, false);
    expect(marketplace.setEnabled).toHaveBeenCalledWith({
      contentType: "group",
      id: "group",
      enabled: false
    });
    expect(agentTeamMarketplace.setEnabled).toHaveBeenCalledWith({
      id: "team",
      enabled: false
    });
    expect(plaza.setEnabled).toHaveBeenCalledWith({
      contentType: "writing_sample",
      id: "sample",
      enabled: false
    });
    expect(controller.list.items.every(({ enabled }) => !enabled)).toBe(true);

    await controller.remove(controller.list.items[0]!);
    expect(marketplace.delete).toHaveBeenCalledWith({
      contentType: "group",
      id: "group"
    });
  });

  it("keeps the switch and the item when the request fails", async () => {
    const { controller, agentTeamMarketplace } = harness([
      publication("agent_team", "team")
    ]);
    await controller.load(1);
    const item = controller.list.items[0]!;
    agentTeamMarketplace.setEnabled.mockRejectedValueOnce(new Error("offline"));
    await controller.setEnabled(item, false);
    expect(item.enabled).toBe(true);
    agentTeamMarketplace.delete.mockRejectedValueOnce(new Error("offline"));
    expect(await controller.remove(item)).toBe(false);
    expect(controller.busy.size).toBe(0);
  });
});

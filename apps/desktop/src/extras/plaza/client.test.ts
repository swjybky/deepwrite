import { describe, expect, it, vi } from "vitest";
import {
  createBlankDwPreset,
  plazaPresetId,
  type DwPreset
} from "@deepwrite/contracts";
import type { MarketplaceRequestOptions } from "../../main/marketplace-request";
import { PlazaClient } from "./client";

const localPreset: DwPreset = {
  ...createBlankDwPreset({ id: "dwp-local", name: "冷面掌世者" }),
  samples: [
    {
      name: "样例",
      rules: "",
      characters: "",
      entries: "",
      state: "",
      previous: "作者自己的正文",
      task: "续写"
    }
  ]
};

function remote(overrides: Record<string, unknown> = {}) {
  return {
    id: "1f0c-22",
    content_type: "dw_preset",
    title: "广场里的名称",
    overview: "简介",
    summary: { persona_name: "掌世者", group_count: 6, mode_count: 1 },
    payload: { preset: { ...localPreset, samples: [] } },
    version: 3,
    status: "published",
    enabled: true,
    download_count: 4,
    like_count: 1,
    liked_by_me: false,
    owner_name: "林墨",
    updated_at: "2030-01-02T00:00:00Z",
    ...overrides
  };
}
const experience = (overrides: Record<string, unknown> = {}) =>
  remote({
    content_type: "experience",
    workspace_type: "mystery",
    summary: { character_count: 2 },
    payload: { content: "规则" },
    ...overrides
  });

function harness(
  respond: (path: string, method: string) => unknown = () => remote()
) {
  const request = vi.fn(
    async (method: string, path: string, _options: MarketplaceRequestOptions) =>
      respond(path, method)
  );
  const installed = new Map<string, DwPreset>();
  const install = vi.fn(async (preset: DwPreset) => {
    const alreadyInstalled = installed.has(preset.id);
    installed.set(preset.id, preset);
    return {
      preset: {
        id: preset.id,
        name: preset.name,
        description: preset.description,
        version: preset.version,
        personaName: preset.persona.name,
        groupCount: preset.groups.length,
        variantCount: 6,
        modeCount: preset.modes.length,
        updatedAt: "2030-01-02T00:00:00.000Z"
      },
      renamed: false,
      alreadyInstalled
    };
  });
  const client = new PlazaClient({ request }, {
    get: async () => localPreset,
    install
  } as never);
  return { client, request, install };
}

describe("plaza client", () => {
  it("publishes a local preset without its test samples", async () => {
    const { client, request } = harness();
    await client.publish({
      contentType: "dw_preset",
      presetId: "dwp-local",
      title: "名称",
      overview: ""
    });
    const [method, path, options] = request.mock.calls[0]!;
    expect([method, path]).toEqual(["POST", "/market/v1/plaza/dw-presets"]);
    expect(options).toMatchObject({
      authenticated: true,
      body: {
        title: "名称",
        enabled: true,
        payload: { preset: { samples: [] } }
      }
    });
    expect(JSON.stringify(options)).not.toContain("作者自己的正文");
  });

  it("sends the edited version and leaves visibility alone on update", async () => {
    const { client, request } = harness(() => experience());
    await client.update({
      id: "a/b",
      version: 3,
      publication: {
        contentType: "experience",
        workspaceType: "mystery",
        title: "名称",
        overview: "",
        content: "规则"
      }
    });
    expect(request).toHaveBeenCalledWith(
      "PUT",
      "/market/v1/plaza/experiences/a%2Fb",
      {
        authenticated: true,
        body: {
          title: "名称",
          overview: "",
          workspace_type: "mystery",
          payload: { content: "规则" },
          version: 3
        }
      }
    );
  });

  it("skips listed items it does not understand", async () => {
    const { client, request } = harness(() => ({
      items: [
        experience(),
        experience({ workspace_type: "poem" }),
        null,
        experience({ id: "second" })
      ],
      page: 1,
      total: 4,
      total_pages: 1
    }));
    const page = await client.list({
      contentType: "experience",
      workspaceType: "mystery",
      query: "人物",
      sort: "likes"
    });
    expect(page.items.map(({ id }) => id)).toEqual(["1f0c-22", "second"]);
    const url = new URL(request.mock.calls[0]![1], "https://example.test");
    expect(url.pathname).toBe("/market/v1/plaza/experiences");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      q: "人物",
      workspace_type: "mystery",
      sort: "likes"
    });
  });

  it("installs under an id tied to the published version and counts one download", async () => {
    const { client, request, install } = harness();
    const first = await client.installPreset({ id: "1f0c-22" });
    expect(first).toMatchObject({
      preset: { id: plazaPresetId("1f0c-22", 3), name: "广场里的名称" },
      alreadyInstalled: false,
      downloadCounted: true
    });
    const again = await client.installPreset({ id: "1f0c-22" });
    expect(again).toMatchObject({
      alreadyInstalled: true,
      downloadCounted: false
    });
    expect(install).toHaveBeenCalledTimes(2);
    expect(
      request.mock.calls.filter(([, path]) => path.endsWith("/download"))
    ).toHaveLength(1);
  });

  it("keeps the installed preset when the download cannot be counted", async () => {
    const { client } = harness((path) => {
      if (path.endsWith("/download")) throw new Error("offline");
      return remote();
    });
    expect(await client.installPreset({ id: "1f0c-22" })).toMatchObject({
      alreadyInstalled: false,
      downloadCounted: false
    });
  });

  it("refuses a preset this version cannot read", async () => {
    const { client, install } = harness(() =>
      remote({ payload: { preset: { schema: "future" } } })
    );
    await expect(client.installPreset({ id: "x" })).rejects.toMatchObject({
      code: "plaza.unsupported_content"
    });
    expect(install).not.toHaveBeenCalled();
  });
});

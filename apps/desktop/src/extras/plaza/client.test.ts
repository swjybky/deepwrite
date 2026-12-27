import { describe, expect, it, vi } from "vitest";
import {
  createBlankDwPreset,
  plazaPresetId,
  type DwPreset,
  type PublicManualRevisionRecord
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
        timeoutMs: expect.any(Number),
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

  const record: PublicManualRevisionRecord = {
    id: "mr_ab12",
    title: "导语 · 手搓修改（1处）",
    overallNote: "",
    savedAt: "2030-01-01T00:00:00Z",
    changes: [
      {
        id: "chg_01",
        kind: "replace",
        before: "改前",
        after: "改后",
        beforeStart: 3,
        afterStart: 3,
        contextBefore: "",
        contextAfter: "",
        reason: "",
        possibleNoise: false
      }
    ]
  };

  it("reads back the records it published, and older content without any", async () => {
    let payload: unknown;
    const { client, request } = harness(() => experience({ payload }));
    payload = { content: "规则" };
    expect(
      await client.publish({
        contentType: "experience",
        workspaceType: "short",
        title: "名称",
        overview: "",
        content: "规则",
        records: [record]
      })
    ).toMatchObject({ records: [], recordCount: 0 });
    payload = (
      request.mock.calls[0]![2].body as { payload: Record<string, unknown> }
    ).payload;
    expect(payload).toMatchObject({
      records: [
        {
          overall_note: "",
          saved_at: "2030-01-01T00:00:00Z",
          changes: [{ before_start: 3, possible_noise: false }]
        }
      ]
    });
    expect(
      await client.detail({ contentType: "experience", id: "1" })
    ).toMatchObject({ records: [record] });
  });

  it("does not send more records than the plaza accepts", async () => {
    const { client, request } = harness();
    await expect(
      client.publish({
        contentType: "experience",
        workspaceType: "short",
        title: "名称",
        overview: "",
        content: "规则",
        records: [
          {
            ...record,
            changes: [{ ...record.changes[0]!, before: "字".repeat(400_000) }]
          }
        ]
      })
    ).rejects.toMatchObject({ code: "plaza.records_too_large" });
    expect(request).not.toHaveBeenCalled();
  });

  const writing = (overrides: Record<string, unknown> = {}) =>
    remote({
      content_type: "writing_sample",
      summary: { character_count: 2, excerpt: "正文" },
      payload: { body: "正文", custom_model: "某模型" },
      writing: {
        model_id: "",
        provider: "",
        model: "某模型",
        thinking_level: ""
      },
      ratings: { count: 0, ai_flavor: null, fluency: null, appeal: null },
      my_rating: null,
      content_locked: true,
      ...overrides
    });

  it("reads a sample nobody rated and leaves locked content out of an update", async () => {
    const { client, request } = harness(() => writing());
    expect(
      await client.update({
        id: "w",
        version: 3,
        publication: {
          contentType: "writing_sample",
          title: "新标题",
          overview: ""
        }
      })
    ).toMatchObject({
      body: "正文",
      ratings: { count: 0, aiFlavor: null },
      myRating: null,
      contentLocked: true
    });
    expect(request.mock.calls[0]![2].body).toEqual({
      title: "新标题",
      overview: "",
      version: 3
    });
  });

  it("filters samples by model and sends whole scores", async () => {
    const { client, request } = harness((path) =>
      path.endsWith("/rating")
        ? {
            ratings: { count: 1, ai_flavor: 0, fluency: 90, appeal: 85 },
            my_rating: { ai_flavor: 0, fluency: 90, appeal: 85 }
          }
        : {
            items: [writing(), writing({ ratings: null })],
            page: 1,
            total: 2,
            total_pages: 1
          }
    );
    const page = await client.list({
      contentType: "writing_sample",
      modelId: "m-1",
      sort: "ai_flavor"
    });
    expect(page.items).toHaveLength(1);
    expect(request.mock.calls[0]![1]).toBe(
      "/market/v1/plaza/writing-samples?page=1&page_size=20&model_id=m-1&sort=ai_flavor"
    );
    expect(
      await client.rate({ id: "w", aiFlavor: 0, fluency: 90, appeal: 85 })
    ).toMatchObject({ ratings: { count: 1 }, myRating: { aiFlavor: 0 } });
    expect(request.mock.calls[1]).toEqual([
      "PUT",
      "/market/v1/plaza/writing-samples/w/rating",
      { authenticated: true, body: { ai_flavor: 0, fluency: 90, appeal: 85 } }
    ]);
  });

  it("keeps the readable part of the model list and the ranking", async () => {
    const row = {
      model_id: "m-1",
      provider: "提供商",
      model: "模型甲",
      thinking_level: "",
      item_count: 1,
      rating_count: 2,
      ai_flavor: null,
      fluency: null,
      appeal: null,
      ranked: false
    };
    const { client, request } = harness((path) =>
      path.includes("ranking")
        ? {
            items: [row, { ...row, model_id: 3 }],
            page: 1,
            total: 2,
            total_pages: 1
          }
        : {
            providers: [
              {
                id: "p",
                name: "提供商",
                models: [
                  { id: "m-1", name: "模型甲", thinking_levels: ["低", "高"] },
                  { id: "m-2", name: "模型乙" }
                ]
              },
              { id: "q", name: "" }
            ]
          }
    );
    expect(await client.writingModels()).toEqual([
      {
        id: "p",
        name: "提供商",
        models: [{ id: "m-1", name: "模型甲", thinkingLevels: ["低", "高"] }]
      }
    ]);
    expect(
      (await client.writingRanking({ byLevel: true, sort: "appeal" })).items
    ).toEqual([expect.objectContaining({ modelId: "m-1", ranked: false })]);
    expect(request.mock.calls[1]![1]).toContain("by_level=true&sort=appeal");
  });

  it("lists every kind of publication together and skips unknown kinds", async () => {
    const {
      content_type: _type,
      payload: _payload,
      liked_by_me: _liked,
      owner_name: _owner,
      ...row
    } = writing();
    const base = {
      ...row,
      workspace_type: "",
      created_at: "2030-01-01T00:00:00Z"
    };
    const { client, request } = harness(() => ({
      items: [
        { ...base, kind: "writing_sample" },
        { ...base, kind: "skill_group", summary: { entry_count: 3 } },
        { ...base, kind: "agent_team", summary: { member_count: 2 } },
        {
          ...base,
          kind: "experience",
          workspace_type: "short",
          summary: { character_count: 5, record_count: 1 }
        },
        { ...base, kind: "poem", summary: {} }
      ],
      page: 1,
      total: 5,
      total_pages: 1
    }));
    const page = await client.publications({ type: "skills", query: "名" });
    expect(page.items.map(({ kind, summary }) => [kind, summary])).toEqual([
      ["writing_sample", { characterCount: 2, excerpt: "正文" }],
      ["skill_group", { entryCount: 3 }],
      ["agent_team", { memberCount: 2 }],
      ["experience", { characterCount: 5, recordCount: 1 }]
    ]);
    expect(request.mock.calls[0]).toEqual([
      "GET",
      expect.stringMatching(/^\/market\/v1\/me\/publications\?.*type=skills/u),
      { authenticated: true }
    ]);
  });
});

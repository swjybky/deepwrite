import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MarketplaceClientError } from "../marketplace-response";
import { createOfficialMcp, handleOfficialMcpCommand } from "./official";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "official-mcp-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const subscription = (activated: boolean, thisDevice = activated) => ({
  available: true,
  price: "6",
  period_days: 30,
  subscription: {
    status: "active",
    expires_at: "2027-01-01T00:00:00Z",
    activated,
    this_device: thisDevice
  }
});
const activation = {
  relay_url: "https://relay.example.test",
  device_id: "eec2af0a-34c4-4b9f-a207-6db314912065",
  device_secret: "dwd_secret",
  client_token: "dwc_token",
  mcp_url: "https://relay.example.test/mcp"
};

function setup(responses: Record<string, unknown>, authenticated = true) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const relay = {
    bindOfficial: vi.fn(async () => {}),
    unbind: vi.fn(async () => {}),
    local: vi.fn(async () => ({
      bound: false,
      mcpUrl: "",
      status: "disabled"
    })),
    clientToken: vi.fn(async () => "dwc_token")
  };
  const request = vi.fn(
    async (method: string, path: string, options: { body?: unknown }) => {
      calls.push({ method, path, body: options.body });
      const key = method + " " + path.split("?")[0];
      const value = responses[key];
      if (value instanceof Error) throw value;
      return typeof value === "function" ? (value as () => unknown)() : value;
    }
  );
  const official = createOfficialMcp({
    directory,
    marketplace: () => ({
      session: async () => ({ authenticated }) as never,
      request
    }),
    siteKey: async () => "sk-site",
    relay
  });
  return { official, relay, calls };
}

it("returns a signed-out overview without calling the site", async () => {
  const { official, calls } = setup({}, false);
  const view = await official.settings({ action: "overview" });
  expect(view).toMatchObject({ signedIn: false, subscription: null });
  expect(calls).toHaveLength(0);
});

it("binds this computer after the first purchase and keeps one install id", async () => {
  let status = subscription(false);
  const { official, relay, calls } = setup({
    "GET /market/v1/mcp/subscription": () => status,
    "POST /market/v1/mcp/subscription/purchase": {},
    "POST /market/v1/mcp/subscription/activate": () => {
      status = subscription(true);
      return activation;
    }
  });
  const key = "6f1c2b8e-6d0a-4c3e-9b1a-2f3d4e5f6a7b";
  const view = await official.settings({
    action: "purchase",
    idempotencyKey: key
  });
  expect(calls[0]?.body).toEqual({ site_key: "sk-site", idempotency_key: key });
  expect(relay.bindOfficial).toHaveBeenCalledWith({
    relayUrl: activation.relay_url,
    deviceId: activation.device_id,
    deviceSecret: activation.device_secret,
    clientToken: activation.client_token,
    mcpUrl: activation.mcp_url
  });
  expect(view.subscription).toMatchObject({
    activated: true,
    thisDevice: true
  });
  const ids = calls
    .filter((call) => call.path.includes("install_id") || call.body)
    .map((call) =>
      call.path.includes("install_id")
        ? call.path.split("install_id=")[1]
        : (call.body as { install_id?: string }).install_id
    )
    .filter(Boolean);
  expect(new Set(ids).size).toBe(1);
});

it("does not take over another computer after a renewal", async () => {
  const { official, relay } = setup({
    "GET /market/v1/mcp/subscription": subscription(true, false),
    "POST /market/v1/mcp/subscription/redeem": {}
  });
  await official.settings({ action: "redeem", code: " DWMCP-AAAA " });
  expect(relay.bindOfficial).not.toHaveBeenCalled();
});

it("rebinds this computer when a renewal follows a revoke", async () => {
  const { official, relay } = setup({
    "GET /market/v1/mcp/subscription": subscription(true),
    "POST /market/v1/mcp/subscription/redeem": {},
    "POST /market/v1/mcp/subscription/activate": activation
  });
  relay.local.mockResolvedValue({
    bound: true,
    mcpUrl: activation.mcp_url,
    status: "unauthorized"
  });
  await official.settings({ action: "redeem", code: "DWMCP-AAAA" });
  expect(relay.bindOfficial).toHaveBeenCalledOnce();
});

it("maps site errors to fixed codes and never forwards remote messages", async () => {
  const { official } = setup({
    "GET /market/v1/mcp/subscription": subscription(false),
    "POST /market/v1/mcp/subscription/purchase": new MarketplaceClientError(
      "insufficient_quota",
      "secret detail sk-site",
      402
    ),
    "POST /market/v1/mcp/subscription/redeem": new MarketplaceClientError(
      "mcp_failed",
      "boom"
    )
  });
  const run = (payload: Parameters<typeof official.settings>[0]) =>
    handleOfficialMcpCommand(
      { id: "cmd_1", type: "officialMcp.settings", payload } as never,
      official
    );
  const purchase = await run({
    action: "purchase",
    idempotencyKey: "6f1c2b8e-6d0a-4c3e-9b1a-2f3d4e5f6a7b"
  });
  expect(purchase).toMatchObject({
    status: "rejected",
    error: { code: "officialMcp.insufficient_quota" }
  });
  expect(JSON.stringify(purchase)).not.toContain("sk-site");
  expect(await run({ action: "redeem", code: "x" })).toMatchObject({
    error: { code: "officialMcp.unavailable" }
  });
});

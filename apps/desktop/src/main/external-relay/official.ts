import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type {
  CommandEnvelope,
  CommandResult,
  MarketplaceSession,
  OfficialMcpIntent,
  OfficialMcpOverview
} from "@deepwrite/contracts";
import {
  readPrivateJson,
  writePrivateJson
} from "../../extras/external-control/control-state-file";
import { rejectedResult } from "../ipc/errors";
import type { MarketplaceRequestOptions } from "../marketplace-request";
import { MarketplaceClientError } from "../marketplace-response";

type Relay = {
  bindOfficial(input: {
    relayUrl: string;
    deviceId: string;
    deviceSecret: string;
    clientToken: string;
    mcpUrl: string;
  }): Promise<void>;
  unbind(): Promise<void>;
  local(): Promise<{ bound: boolean; mcpUrl: string; status: string }>;
  clientToken(): Promise<string>;
};
type Marketplace = {
  session(): Promise<MarketplaceSession>;
  request(
    method: string,
    path: string,
    options: MarketplaceRequestOptions
  ): Promise<unknown>;
};
type Options = {
  directory: string;
  marketplace(): Marketplace | undefined;
  siteKey(): Promise<string | undefined>;
  relay: Relay;
};

const Status = z.object({
  available: z.boolean(),
  price: z.string().max(32),
  period_days: z.number().int().min(0).max(366),
  subscription: z
    .object({
      status: z.enum(["active", "expired", "revoked"]),
      expires_at: z.string(),
      activated: z.boolean(),
      this_device: z.boolean()
    })
    .nullable()
});
const Activation = z.object({
  relay_url: z.string().max(2048),
  device_id: z.string().max(64),
  device_secret: z.string().max(256),
  client_token: z.string().max(256),
  mcp_url: z.string().max(2048)
});
const Install = z.object({ installId: z.string().uuid() });

/** Error codes the renderer translates; anything else becomes "unavailable". */
export const OFFICIAL_MCP_ERRORS = [
  "not_signed_in",
  "no_site_key",
  "invalid_site_key",
  "insufficient_quota",
  "mcp_unavailable",
  "invalid_code",
  "not_subscribed",
  "relay_unavailable",
  "invalid_request"
] as const;
export class OfficialMcpError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function translate(error: unknown): OfficialMcpError {
  if (error instanceof OfficialMcpError) return error;
  if (error instanceof MarketplaceClientError) {
    if (error.code === "marketplace.unauthorized")
      return new OfficialMcpError("not_signed_in");
    if ((OFFICIAL_MCP_ERRORS as readonly string[]).includes(error.code))
      return new OfficialMcpError(error.code);
  }
  return new OfficialMcpError("unavailable");
}

export function createOfficialMcp(options: Options) {
  const marketplace = () => {
    const client = options.marketplace();
    if (!client) throw new OfficialMcpError("unavailable");
    return client;
  };
  const installPath = join(options.directory, "install.json");
  let installId: Promise<string> | undefined;
  const install = () =>
    (installId ??= (async () => {
      const saved = await readPrivateJson(installPath, Install);
      if (saved) return saved.installId;
      const created = randomUUID();
      await writePrivateJson(installPath, { installId: created });
      return created;
    })());

  async function status(): Promise<z.infer<typeof Status>> {
    const id = await install();
    return Status.parse(
      await marketplace().request(
        "GET",
        "/market/v1/mcp/subscription?install_id=" + encodeURIComponent(id),
        { authenticated: true }
      )
    );
  }

  async function overview(): Promise<OfficialMcpOverview> {
    const [session, key, local] = await Promise.all([
      marketplace().session(),
      options.siteKey().catch(() => undefined),
      options.relay.local()
    ]);
    const base = {
      signedIn: session.authenticated,
      hasSiteKey: !!key,
      bound: local.bound,
      mcpUrl: local.mcpUrl
    };
    if (!session.authenticated)
      return {
        ...base,
        available: false,
        price: "",
        periodDays: 0,
        subscription: null
      };
    const remote = await status();
    const sub = remote.subscription;
    return {
      ...base,
      available: remote.available,
      price: remote.price,
      periodDays: remote.period_days,
      subscription: sub && {
        status: sub.status,
        expiresAt: sub.expires_at,
        activated: sub.activated,
        thisDevice: sub.this_device
      }
    };
  }

  async function activate() {
    const data = Activation.parse(
      await marketplace().request(
        "POST",
        "/market/v1/mcp/subscription/activate",
        { authenticated: true, body: { install_id: await install() } }
      )
    );
    await options.relay.bindOfficial({
      relayUrl: data.relay_url,
      deviceId: data.device_id,
      deviceSecret: data.device_secret,
      clientToken: data.client_token,
      mcpUrl: data.mcp_url
    });
  }

  // A purchase or redeem binds this computer at once when nothing is bound yet,
  // or when this computer owns the subscription but lost its credentials to an
  // expiry or revoke, so "开通" stays the only step the user takes.
  async function activateIfNeeded() {
    const sub = (await status()).subscription;
    if (sub?.status !== "active") return;
    if (
      !sub.activated ||
      (sub.this_device &&
        (await options.relay.local()).status === "unauthorized")
    )
      await activate();
  }

  async function apply(intent: OfficialMcpIntent) {
    switch (intent.action) {
      case "overview":
        return;
      case "purchase": {
        const key = await options.siteKey();
        if (!key) throw new OfficialMcpError("no_site_key");
        await marketplace().request(
          "POST",
          "/market/v1/mcp/subscription/purchase",
          {
            authenticated: true,
            body: { site_key: key, idempotency_key: intent.idempotencyKey }
          }
        );
        return activateIfNeeded();
      }
      case "redeem":
        await marketplace().request(
          "POST",
          "/market/v1/mcp/subscription/redeem",
          { authenticated: true, body: { code: intent.code.trim() } }
        );
        return activateIfNeeded();
      case "activate":
        return activate();
      case "unbind":
        return options.relay.unbind();
    }
  }

  return {
    async settings(intent: OfficialMcpIntent): Promise<OfficialMcpOverview> {
      try {
        await apply(intent);
        return await overview();
      } catch (error) {
        throw translate(error);
      }
    },
    clientToken: () => options.relay.clientToken()
  };
}

type OfficialMcpCommand = Extract<
  CommandEnvelope,
  { type: "officialMcp.settings" | "officialMcp.clientToken" }
>;
export function isOfficialMcpCommand(
  command: CommandEnvelope
): command is OfficialMcpCommand {
  return (
    command.type === "officialMcp.settings" ||
    command.type === "officialMcp.clientToken"
  );
}

export async function handleOfficialMcpCommand(
  command: OfficialMcpCommand,
  officialMcp: ReturnType<typeof createOfficialMcp>
): Promise<CommandResult> {
  try {
    const payload =
      command.type === "officialMcp.settings"
        ? await officialMcp.settings(command.payload)
        : { token: await officialMcp.clientToken() };
    return { status: "accepted", requestId: command.id, payload };
  } catch (error) {
    // Only fixed codes cross IPC: remote messages may carry credentials.
    const code =
      error instanceof OfficialMcpError
        ? error.code
        : error instanceof Error && error.message === "invalid_device_key"
          ? "not_activated"
          : "unavailable";
    return rejectedResult(
      command.id,
      "officialMcp." + code,
      "Official MCP request failed."
    );
  }
}

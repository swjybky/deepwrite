import { execFile } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { promisify } from "node:util";
import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { LocalAgentProbe, LocalSdkContext } from "./local-agent-sdk";

const execute = promisify(execFile);
const statusSchema = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().nullish(),
  apiProvider: z.string().nullish(),
  apiKeySource: z.string().nullish(),
  email: z.string().nullish(),
  orgId: z.string().nullish(),
  orgName: z.string().nullish(),
  subscriptionType: z.string().nullish()
});

type Access = {
  identity: string;
  account: string;
  auth: "claude" | "api" | "cloud";
  accepts(account: AccountInfo): boolean;
};

// auth status reports "pro" while accountInfo() reports "Claude Pro".
export const claudePlanName = (value?: string | null) =>
  value
    ?.trim()
    .toLowerCase()
    .replace(/^claude /u, "");

// Bind an existing API credential without exposing it (even in a probe result).
// A cloud provider flag alone says nothing about which account would be billed.
function access(
  provider: "firstParty" | "bedrock" | "foundry",
  credential: string,
  scope: string,
  label: string,
  source?: string,
  email?: string
): Access {
  const identity = createHmac("sha256", credential)
    .update(JSON.stringify(["deepwrite-claude", provider, scope, source]))
    .digest("hex");
  return {
    identity,
    account: label + " · " + identity.slice(0, 8),
    auth: provider === "firstParty" ? "api" : "cloud",
    accepts: (account) =>
      account.apiProvider === provider &&
      (account.apiKeySource ?? "none") === (source ?? "none") &&
      (account.tokenSource ?? "none") === "none" &&
      !account.subscriptionType &&
      (!email || account.email === email)
  };
}

export async function claudeAccess(
  ctx: LocalSdkContext
): Promise<Access | LocalAgentProbe> {
  const { env, signal } = ctx;
  const restricted: LocalAgentProbe = { state: "restricted", models: [] };
  const bedrock = env.CLAUDE_CODE_USE_BEDROCK;
  const foundry = env.CLAUDE_CODE_USE_FOUNDRY;
  const key = env.ANTHROPIC_API_KEY;
  if (
    [key, bedrock, foundry].filter(Boolean).length > 1 ||
    env.ANTHROPIC_AUTH_TOKEN ||
    env.CLAUDE_CODE_OAUTH_TOKEN ||
    env.CLAUDE_CODE_USE_VERTEX ||
    env.ANTHROPIC_FOUNDRY_AUTH_TOKEN ||
    Object.keys(env).some((name) => /^ANTHROPIC_.*BASE_URL$/iu.test(name))
  )
    return restricted;
  let signedOutExit = false;
  const result = await execute(ctx.executable, ["auth", "status", "--json"], {
    cwd: ctx.tmp,
    env,
    signal,
    timeout: 5000,
    maxBuffer: 65536,
    windowsHide: true,
    killSignal: "SIGKILL"
  }).catch((error: unknown) => {
    // The CLI also writes a JSON result when signed out (exit status 1).
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 1 &&
      "stdout" in error &&
      typeof error.stdout === "string"
    ) {
      signedOutExit = true;
      return { stdout: error.stdout };
    }
    throw new Error("Claude Code account check failed.");
  });
  let payload: unknown;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    return { state: "incompatible", models: [] };
  }
  const status = statusSchema.safeParse(payload);
  if (!status.success || (signedOutExit && status.data.loggedIn))
    return { state: "incompatible", models: [] };
  const { loggedIn, authMethod, apiProvider, apiKeySource, email, orgId } =
    status.data;
  if (!loggedIn) return { state: "signed_out", models: [] };
  if (authMethod === "claude.ai") {
    const { orgName, subscriptionType } = status.data;
    const plan = claudePlanName(subscriptionType);
    const masked = email?.match(/^([^@\s])[^@\s]*@([^@\s])[^@\s]*$/u);
    if (
      apiProvider !== "firstParty" ||
      key ||
      bedrock ||
      foundry ||
      (apiKeySource ?? "none") !== "none" ||
      !masked ||
      !orgId?.trim() ||
      !orgName?.trim() ||
      !plan
    )
      return { ...restricted, auth: "claude" };
    // The unmodified CLI owns the sign-in. Bind this run to its account and
    // billing scope without reading or persisting the underlying credentials.
    return {
      identity: createHash("sha256")
        .update(JSON.stringify(["claude.ai", email, orgId, plan]))
        .digest("hex"),
      auth: "claude",
      account: masked[1] + "***@" + masked[2] + "***",
      accepts: (account) =>
        account.apiProvider === "firstParty" &&
        (account.apiKeySource ?? "none") === "none" &&
        ((account.tokenSource ?? "none") === "none" ||
          account.tokenSource === "claude.ai") &&
        account.email === email &&
        account.organization === orgName &&
        claudePlanName(account.subscriptionType) === plan
    };
  }
  if (authMethod === "third_party") {
    if (
      apiProvider === "bedrock" &&
      bedrock === "1" &&
      env.AWS_BEARER_TOKEN_BEDROCK?.trim() &&
      env.AWS_REGION &&
      /^[a-z]{2}(?:-[a-z]+)+-[0-9]+$/u.test(env.AWS_REGION)
    )
      return access(
        "bedrock",
        env.AWS_BEARER_TOKEN_BEDROCK,
        env.AWS_REGION,
        "Amazon Bedrock"
      );
    if (
      apiProvider === "foundry" &&
      foundry === "1" &&
      env.ANTHROPIC_FOUNDRY_API_KEY?.trim() &&
      env.ANTHROPIC_FOUNDRY_RESOURCE &&
      /^[a-zA-Z0-9-]+$/u.test(env.ANTHROPIC_FOUNDRY_RESOURCE)
    )
      return access(
        "foundry",
        env.ANTHROPIC_FOUNDRY_API_KEY,
        env.ANTHROPIC_FOUNDRY_RESOURCE,
        "Microsoft Foundry"
      );
    return { ...restricted, auth: "cloud" };
  }
  if (apiProvider !== "firstParty" || bedrock || foundry) return restricted;
  if (
    authMethod === "api_key" &&
    apiKeySource === "ANTHROPIC_API_KEY" &&
    key?.trim()
  )
    return access(
      "firstParty",
      key,
      orgId ?? "",
      "Anthropic API",
      apiKeySource
    );
  if (
    !key &&
    (authMethod === "console" || authMethod === "api_key") &&
    apiKeySource === "/login managed key" &&
    email &&
    orgId
  )
    return access(
      "firstParty",
      email,
      orgId,
      "Anthropic Console",
      apiKeySource,
      email
    );
  return restricted;
}

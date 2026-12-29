import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AppLocale } from "../localization/locale";
import { savePiOAuth } from "./local-pi-codex-auth";

const clientId = "app_EMoamEEZ73f0CkXaXp7hrann";
const callbackPath = "/auth/callback";
const loginMessages = {
  "zh-CN": {
    success: "Pi 已登录 ChatGPT。可以关闭此页面并返回 DeepWrite。",
    failure: "未能完成 Pi 登录。请返回 DeepWrite 重试。"
  },
  "en-US": {
    success:
      "Pi is signed in to ChatGPT. You can close this page and return to DeepWrite.",
    failure: "Pi sign-in failed. Return to DeepWrite and try again."
  }
};
interface LoginOptions {
  agentDir: string;
  revision: string;
  signal: AbortSignal;
  locale?: AppLocale;
  openExternal(url: string): Promise<void>;
  fetch(url: string, init: RequestInit): Promise<Response>;
}

export class PiLoginNetworkError extends Error {
  constructor() {
    super("Could not reach ChatGPT.");
  }
}

async function exchangeCode(
  options: LoginOptions,
  code: string,
  verifier: string,
  redirect: string,
  signal: AbortSignal
) {
  const exchangeSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const response = await options
    .fetch("https://auth.openai.com/oauth/token", {
      method: "POST",
      signal: exchangeSignal,
      redirect: "error",
      credentials: "omit",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: redirect
      }).toString()
    })
    .catch(() => {
      signal.throwIfAborted();
      throw new PiLoginNetworkError();
    });
  if (response.status === 407 || response.status >= 500)
    throw new PiLoginNetworkError();
  if (!response.ok) throw new Error("ChatGPT did not authorize this login.");
  const grant: unknown = await response.json().catch((error: unknown) => {
    if (exchangeSignal.aborted || error instanceof TypeError)
      throw new PiLoginNetworkError();
    throw error;
  });
  if (exchangeSignal.aborted) throw new PiLoginNetworkError();
  await savePiOAuth(options.agentDir, options.revision, grant, signal);
}

export async function loginPiChatGPT(
  options: LoginOptions,
  callbackPort = 1455
) {
  if (!options.revision) throw new Error("Recheck Pi first.");
  const messages = loginMessages[options.locale ?? "zh-CN"];
  const reply = (response: ServerResponse, status: number) => {
    response.writeHead(status, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      Connection: "close"
    });
    response.end(status === 200 ? messages.success : messages.failure);
  };
  const lifecycle = new AbortController();
  const signal = AbortSignal.any([
    options.signal,
    lifecycle.signal,
    AbortSignal.timeout(300_000)
  ]);
  const server = createServer();
  try {
    signal.throwIfAborted();
    // Pi and the Codex CLI share a registered redirect. Bind before sending
    // the user to ChatGPT so a busy port never routes a code to another app.
    server.listen({ host: "127.0.0.1", port: callbackPort, signal });
    await once(server, "listening", { signal });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No callback.");
    const host = "localhost:" + address.port;
    const redirect = "http://" + host + callbackPath;
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    const url = new URL("https://auth.openai.com/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: "code",
      scope: "openid profile email offline_access",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      state,
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
      originator: "pi"
    }).toString();
    await new Promise<void>((resolve, reject) => {
      let claimed = false;
      const fail = () => reject(new Error("ChatGPT login failed."));
      signal.addEventListener("abort", fail, { once: true });
      server.once("error", fail);
      server.on("request", (request, response) => {
        if (
          request.method !== "GET" ||
          request.headers.host !== host ||
          !request.url?.startsWith(callbackPath + "?")
        )
          return reply(response, 404);
        const params = new URLSearchParams(
          request.url.slice(callbackPath.length)
        );
        if (
          params.getAll("state").length !== 1 ||
          params.get("state") !== state
        )
          return reply(response, 400);
        if (claimed || signal.aborted) return reply(response, 409);
        claimed = true;
        const code = params.get("code");
        if (
          params.has("error") ||
          !code?.trim() ||
          params.getAll("code").length !== 1
        ) {
          reply(response, 400);
          return fail();
        }
        void exchangeCode(options, code, verifier, redirect, signal).then(
          () => {
            reply(response, 200);
            resolve();
          },
          (error: unknown) => {
            reply(response, 502);
            if (error instanceof PiLoginNetworkError) reject(error);
            else fail();
          }
        );
      });
      void options.openExternal(url.href).catch(fail);
    });
  } catch (error) {
    // Raw URL, authorization code and token endpoint errors must stay in Main.
    if (error instanceof PiLoginNetworkError) throw error;
    throw new Error("Could not complete Pi sign-in.");
  } finally {
    lifecycle.abort();
    server.closeAllConnections();
  }
}

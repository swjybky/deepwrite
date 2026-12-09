import { app, session } from "electron";
import { antigravityProxyUrl } from "./antigravity-proxy";
import {
  applyNodeHttpProxyEnv,
  applyResolvedNodeHttpProxyUrl,
  captureNodeHttpProxyEnv,
  hasNodeHttpProxyEnv,
  type CapturedNodeHttpProxyEnv
} from "./disable-node-http-proxy-env";

const SYSTEM_PROXY_PROBE_URL = "https://example.com";

const capturedProxyEnv: CapturedNodeHttpProxyEnv = captureNodeHttpProxyEnv();
let proxyUpdate = Promise.resolve();
let requestedMode: "system" | "direct" | undefined;
let preferenceGeneration = 0;

async function syncResolvedSystemHttpProxyEnv(
  generation: number
): Promise<void> {
  if (hasNodeHttpProxyEnv(process.env)) return;
  const resolveProxy = session.defaultSession?.resolveProxy;
  if (typeof resolveProxy !== "function") return;
  try {
    const pac = await resolveProxy.call(
      session.defaultSession,
      SYSTEM_PROXY_PROBE_URL
    );
    if (generation !== preferenceGeneration) return;
    const proxyUrl = antigravityProxyUrl(pac);
    if (proxyUrl) {
      applyResolvedNodeHttpProxyUrl(proxyUrl, process.env);
    }
  } catch {
    // Best-effort discovery for Node utility workers when GUI launches lack shell proxy env.
  }
}

export function applyNetworkProxyPreference(enabled: boolean): void {
  const generation = ++preferenceGeneration;
  applyNodeHttpProxyEnv(enabled, capturedProxyEnv);
  if (!app.isReady()) return;
  const mode = enabled ? "system" : "direct";
  if (requestedMode === mode) {
    // applyNodeHttpProxyEnv just restored the captured env, dropping the URL
    // resolved earlier; resolve again so a changed proxy port is picked up.
    if (mode === "system") {
      proxyUpdate = proxyUpdate
        .catch(() => undefined)
        .then(() => syncResolvedSystemHttpProxyEnv(generation));
    }
    return;
  }
  requestedMode = mode;
  const update = proxyUpdate
    .catch(() => undefined)
    .then(async () => {
      await session.defaultSession.setProxy({ mode });
      // Pooled sockets may otherwise keep using the previous proxy configuration.
      await session.defaultSession.closeAllConnections();
      if (mode === "system" && generation === preferenceGeneration) {
        await syncResolvedSystemHttpProxyEnv(generation);
      }
    });
  proxyUpdate = update;
  void update.catch(() => {
    if (proxyUpdate === update) requestedMode = undefined;
  });
}

export function waitForNetworkProxyPreference(): Promise<void> {
  return proxyUpdate;
}

export function getCapturedNodeHttpProxyEnv(): CapturedNodeHttpProxyEnv {
  return { ...capturedProxyEnv };
}

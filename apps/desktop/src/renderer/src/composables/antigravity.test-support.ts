import type {
  AntigravityApi,
  AntigravitySetupState
} from "@deepwrite/contracts";
import { vi } from "vitest";

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export const fetchedAt = "2026-11-29T06:02:00.000Z";
export const model = {
  id: "synthetic",
  name: "Synthetic model",
  thoughtLevels: []
};

export function antigravityState(
  overrides: Partial<AntigravitySetupState> = {}
): AntigravitySetupState {
  return {
    enabled: true,
    platformSupported: true,
    executable: {
      state: "ready",
      source: "managed",
      version: "1.5.20",
      supportsLogin: true
    },
    install: { state: "idle" },
    account: { state: "unknown" },
    catalog: { models: [], fetching: false, autoAttempted: false },
    loginActive: false,
    runActive: false,
    ...overrides
  };
}

export function stubAntigravityApi(initial = antigravityState()) {
  let state = initial;
  const listeners = new Set<(state: AntigravitySetupState) => void>();
  const unsubscribe = vi.fn(
    (listener: (state: AntigravitySetupState) => void) =>
      listeners.delete(listener)
  );
  function publish(next: AntigravitySetupState) {
    state = next;
    for (const listener of listeners) listener(state);
  }
  const antigravity = {
    setupState: vi.fn<AntigravityApi["setupState"]>(async () => state),
    catalog: vi.fn<AntigravityApi["catalog"]>(async () => state),
    onSetupChanged: vi.fn<AntigravityApi["onSetupChanged"]>((listener) => {
      listeners.add(listener);
      return () => unsubscribe(listener);
    }),
    login: {
      start: vi.fn<AntigravityApi["login"]["start"]>(),
      submit: vi.fn<AntigravityApi["login"]["submit"]>(async () => state),
      cancel: vi.fn<AntigravityApi["login"]["cancel"]>(async () => state)
    },
    prepareWork: vi.fn<AntigravityApi["prepareWork"]>(),
    detect: vi.fn<AntigravityApi["detect"]>(async () => state),
    checkUpdate: vi.fn<AntigravityApi["checkUpdate"]>(async () => state),
    updateLocal: vi.fn<AntigravityApi["updateLocal"]>(async () => state),
    download: vi.fn<AntigravityApi["download"]>(async () => state),
    cancelDownload: vi.fn<AntigravityApi["cancelDownload"]>(async () => state),
    install: vi.fn<AntigravityApi["install"]>(async () => state),
    verifyAccount: vi.fn<AntigravityApi["verifyAccount"]>(async () => state),
    usage: vi.fn<AntigravityApi["usage"]>(async () => ({
      state: "ready",
      fetchedAt,
      groups: []
    }))
  };
  const localStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn()
  };
  const windowTarget = Object.assign(new EventTarget(), {
    deepwrite: { antigravity },
    localStorage
  });
  vi.stubGlobal("window", windowTarget);
  return { antigravity, localStorage, publish, unsubscribe, windowTarget };
}

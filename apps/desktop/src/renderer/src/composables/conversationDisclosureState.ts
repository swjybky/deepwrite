import {
  computed,
  inject,
  provide,
  reactive,
  watch,
  type InjectionKey
} from "vue";

export const MAX_DISCLOSURE_SESSIONS = 2;

interface DisclosureContext {
  sessions: Map<string, Map<string, boolean>>;
  sessionId: () => string;
  subpath: () => readonly string[];
  touchSession: (id: string) => void;
}

const DISCLOSURE_CONTEXT: InjectionKey<DisclosureContext> = Symbol(
  "conversation-disclosure"
);

function createDisclosureRoot(sessionId: () => string): DisclosureContext {
  const sessions = reactive(new Map<string, Map<string, boolean>>());

  function pruneSessions(activeId: string): void {
    if (sessions.size <= MAX_DISCLOSURE_SESSIONS) return;
    for (const key of sessions.keys()) {
      if (sessions.size <= MAX_DISCLOSURE_SESSIONS) break;
      if (key === activeId) continue;
      sessions.delete(key);
    }
  }

  function touchSession(id: string): void {
    const existing = sessions.get(id);
    if (existing) {
      sessions.delete(id);
      sessions.set(id, existing);
    }
    pruneSessions(id);
  }

  return {
    sessions,
    sessionId,
    subpath: () => [],
    touchSession
  };
}

export function provideConversationDisclosureState(
  sessionId: () => string
): void {
  const root = createDisclosureRoot(sessionId);
  watch(
    sessionId,
    (next, previous) => {
      if (previous !== undefined && next !== previous) {
        root.touchSession(next);
      }
    },
    { flush: "sync" }
  );
  provide(DISCLOSURE_CONTEXT, root);
}

export function provideConversationDisclosureScope(id: () => string): void {
  const parent = inject(DISCLOSURE_CONTEXT, undefined);
  const root = parent ?? createDisclosureRoot(() => "");
  provide(DISCLOSURE_CONTEXT, {
    sessions: root.sessions,
    sessionId: root.sessionId,
    subpath: () => [...root.subpath(), id()],
    touchSession: root.touchSession
  });
}

export function useConversationDisclosure(id: () => string) {
  const parent = inject(DISCLOSURE_CONTEXT, undefined);
  const root = parent ?? createDisclosureRoot(() => "");
  const key = () => {
    const prefix = root.subpath();
    const leaf = id();
    return prefix.length ? `${prefix.join("\u0000")}\u0000${leaf}` : leaf;
  };
  return computed({
    get: () => root.sessions.get(root.sessionId())?.get(key()) ?? false,
    set: (open: boolean) => {
      const currentSession = root.sessionId();
      const itemKey = key();
      let bucket = root.sessions.get(currentSession);
      if (open) {
        if (bucket) {
          root.sessions.delete(currentSession);
        } else {
          bucket = reactive(new Map<string, boolean>());
        }
        root.sessions.set(currentSession, bucket);
        bucket.set(itemKey, true);
        root.touchSession(currentSession);
      } else if (bucket) {
        bucket.delete(itemKey);
        if (bucket.size === 0) {
          root.sessions.delete(currentSession);
        }
      }
    }
  });
}

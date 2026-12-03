import {
  createMessageLocation,
  resolveMessageLocation,
  type MessageLocation
} from "./message-locations";
import { customRef, reactive, toRaw, type Ref } from "vue";
import type { ChatMessage } from "../../types/conversation";

const rawByProxy = new WeakMap<object, object>();
export function unwrapMessageValue<Value>(value: Value): Value {
  if (!value || typeof value !== "object") return value;
  const raw = toRaw(value);
  return (rawByProxy.get(raw) ?? raw) as Value;
}

export type MessageMutation =
  | { type: "structure"; changedMessages?: ChatMessage[] }
  | {
      type: "field";
      message: ChatMessage;
      path: (string | number)[];
      previous: unknown;
      value: unknown;
      removed: boolean;
      appendText?: string;
    };

export interface TrackedMessages {
  messages: Ref<ChatMessage[]>;
  findById(messageId: string): ChatMessage | undefined;
  appendText(target: object, key: string, text: string): void;
  replaceLoaded(messages: ChatMessage[]): void;
  subscribe(listener: (mutation: MessageMutation) => void): () => void;
}

function toArrayIndex(key: string): string | number {
  const first = key.charCodeAt(0);
  if (first < 48 || first > 57) return key;
  const num = Number(key);
  return Number.isInteger(num) && num >= 0 && String(num) === key ? num : key;
}

/** Track writes as they happen, without subscribing to or walking old payloads.
 * Vue still owns presentation reactivity; these lazy proxies only journal the
 * changed path. Public nested mutations remain observable for existing callers.
 */
export function createTrackedMessages(initial: ChatMessage[]): TrackedMessages {
  const listeners = new Set<(mutation: MessageMutation) => void>();
  const messageProxyByRaw = new WeakMap<ChatMessage, ChatMessage>();
  let replacingLoaded = false;
  let pendingAppend: { target: object; key: string; text: string } | undefined;
  let indexedMessages: Map<string, ChatMessage> | undefined;
  const notify = (mutation: MessageMutation) => {
    if (mutation.type === "structure") indexedMessages = undefined;
    for (const listener of listeners) listener(mutation);
  };
  const unwrap = unwrapMessageValue;

  function wrapMessageRoot(rawMessage: ChatMessage): ChatMessage {
    const cached = messageProxyByRaw.get(rawMessage);
    if (cached) return cached;
    const proxy = wrap(
      rawMessage,
      rawMessage,
      createMessageLocation(rawMessage)
    ) as ChatMessage;
    messageProxyByRaw.set(rawMessage, proxy);
    return proxy;
  }

  function wrap(
    target: object,
    message?: ChatMessage,
    location?: MessageLocation
  ): object {
    const isArray = Array.isArray(target);
    const isMessageRoot = Boolean(message && !location?.parent);
    let childProxies: Map<string, { raw: object; proxy: object }> | undefined;

    const proxy = new Proxy(target, {
      get(source, key, receiver) {
        const value = Reflect.get(source, key, receiver);
        if (
          typeof value !== "object" ||
          value === null ||
          typeof key === "symbol" ||
          (key.charCodeAt(0) === 95 && key.startsWith("__v_"))
        )
          return value;
        if (!message) {
          const cachedRoot = messageProxyByRaw.get(value as ChatMessage);
          if (cachedRoot) return cachedRoot;
          const rawMessage = unwrap(value) as ChatMessage;
          return wrapMessageRoot(rawMessage);
        }
        const cached = childProxies?.get(key);
        if (cached) {
          if (cached.raw === value) return cached.proxy;
          const raw = unwrap(value) as object;
          if (cached.raw === raw) return cached.proxy;
          const part = isArray ? toArrayIndex(key) : key;
          const nextProxy = wrap(
            raw,
            message,
            createMessageLocation(raw, location!, part)
          );
          cached.raw = raw;
          cached.proxy = nextProxy;
          return nextProxy;
        }
        const raw = unwrap(value) as object;
        const part = isArray ? toArrayIndex(key) : key;
        const nextProxy = wrap(
          raw,
          message,
          createMessageLocation(raw, location!, part)
        );
        (childProxies ??= new Map()).set(key, { raw, proxy: nextProxy });
        return nextProxy;
      },
      set(source, key, value) {
        const previous = Reflect.get(source, key);
        const next = unwrap(value);
        if (Object.is(previous, next)) return true;
        const applied = Reflect.set(source, key, next);
        if (!applied || typeof key === "symbol") return applied;
        if (childProxies) {
          if (key === "length" && isArray) childProxies.clear();
          else childProxies.delete(key);
        }
        if (!message || (isMessageRoot && key === "id")) {
          const replaced =
            message ??
            (previous &&
            next &&
            typeof previous === "object" &&
            typeof next === "object" &&
            Reflect.get(previous, "id") === Reflect.get(next, "id")
              ? (next as ChatMessage)
              : undefined);
          notify({
            type: "structure",
            ...(replaced ? { changedMessages: [replaced] } : {})
          });
        } else {
          if (unwrap(findById(message.id)) !== message) return true;
          const currentPath = resolveMessageLocation(location!, unwrap);
          if (!currentPath) return true;
          const part = isArray ? toArrayIndex(key) : key;
          // Array truncation is represented as replacement of that array; its
          // synthetic length property is not part of the JSON document.
          notify({
            type: "field",
            message,
            path:
              key === "length" && isArray
                ? currentPath
                : [...currentPath, part],
            previous,
            value: key === "length" && isArray ? source : next,
            removed: next === undefined,
            ...(pendingAppend?.target === source &&
            pendingAppend.key === key &&
            typeof previous === "string"
              ? { appendText: pendingAppend.text }
              : {})
          });
        }
        return true;
      },
      deleteProperty(source, key) {
        if (!Reflect.has(source, key)) return true;
        const previous = Reflect.get(source, key);
        if (!Reflect.deleteProperty(source, key)) return false;
        if (typeof key === "symbol") return true;
        childProxies?.delete(key);
        if (!message) notify({ type: "structure" });
        else {
          if (unwrap(findById(message.id)) !== message) return true;
          const currentPath = resolveMessageLocation(location!, unwrap);
          if (!currentPath) return true;
          const part = isArray ? toArrayIndex(key) : key;
          notify({
            type: "field",
            message,
            path: [...currentPath, part],
            previous,
            value: undefined,
            removed: true
          });
        }
        return true;
      }
    });
    rawByProxy.set(proxy, target);
    return proxy;
  }

  let current = reactive(wrap(initial) as ChatMessage[]);
  const messages = customRef<ChatMessage[]>((track, trigger) => ({
    get() {
      track();
      return current;
    },
    set(next) {
      if (next === current) return;
      const previous = replacingLoaded
        ? undefined
        : new Map(current.map((message) => [message.id, unwrap(message)]));
      current = reactive(wrap(unwrap(next) as ChatMessage[]) as ChatMessage[]);
      const changedMessages = previous
        ? current.filter(
            (message) => previous.get(message.id) !== unwrap(message)
          )
        : undefined;
      trigger();
      notify({
        type: "structure",
        ...(changedMessages ? { changedMessages } : {})
      });
    }
  }));
  function findById(messageId: string): ChatMessage | undefined {
    indexedMessages ??= new Map(
      current.map((message) => [message.id, message])
    );
    return indexedMessages.get(messageId);
  }
  return {
    messages,
    replaceLoaded(next) {
      replacingLoaded = true;
      try {
        messages.value = next;
      } finally {
        replacingLoaded = false;
      }
    },
    appendText(target, key, text) {
      const previous = pendingAppend;
      pendingAppend = { target: unwrap(target) as object, key, text };
      try {
        Reflect.set(target, key, `${Reflect.get(target, key) ?? ""}${text}`);
      } finally {
        pendingAppend = previous;
      }
    },
    findById,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

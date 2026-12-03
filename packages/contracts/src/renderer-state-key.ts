import { z } from "zod";
import { RENDERER_STATE_KEY_MAX_LENGTH } from "./renderer-primitives";
export {
  RENDERER_STATE_KEY_MAX_LENGTH,
  conversationHistoryKeyFor
} from "./renderer-primitives";

export const RENDERER_STATE_KEY_PREFIXES = [
  "conversation-history:",
  "conversation-preferences:"
] as const;

const RENDERER_STATE_KEY_PATTERN =
  /^(?:conversation-history:|conversation-preferences:)(?:[A-Za-z0-9!()*'._~:-]|%[0-9A-Fa-f]{2})+$/u;

export const RendererStateKeySchema = z
  .string()
  .max(RENDERER_STATE_KEY_MAX_LENGTH)
  .regex(
    RENDERER_STATE_KEY_PATTERN,
    "Renderer state key must use an allowed conversation prefix and encoded suffix."
  );
export type RendererStateKey = z.infer<typeof RendererStateKeySchema>;

/** Logical conversation key of a synced work, as the workspace names it. */
export function bookConversationLogicalKey(syncKey: string): string | null {
  if (syncKey.startsWith("book:")) return `${syncKey.slice(5)}:chat`;
  if (syncKey.startsWith("long-book:"))
    return `long:${encodeURIComponent(syncKey.slice(10))}:chat`;
  if (syncKey.startsWith("mystery-book:"))
    return `mystery:${encodeURIComponent(syncKey.slice(13))}:chat`;
  return null;
}

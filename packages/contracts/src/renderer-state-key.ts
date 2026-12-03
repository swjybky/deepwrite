import { z } from "zod";
import { RENDERER_STATE_KEY_MAX_LENGTH } from "./renderer-primitives";
export {
  RENDERER_STATE_KEY_MAX_LENGTH,
  conversationHistoryKeyFor
} from "./renderer-primitives";

const RENDERER_STATE_KEY_PATTERN =
  /^(?:conversation-history:|conversation-preferences:)(?:[A-Za-z0-9!()*'._~:-]|%[0-9A-Fa-f]{2})+$/u;

export const RendererStateKeySchema = z
  .string()
  .max(RENDERER_STATE_KEY_MAX_LENGTH)
  .regex(
    RENDERER_STATE_KEY_PATTERN,
    "Renderer state key must use an allowed conversation prefix and encoded suffix."
  );

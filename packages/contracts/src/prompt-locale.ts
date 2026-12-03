import { z } from "zod";
import { PROMPT_LOCALES } from "./prompt-locale-constants";
export {
  DEFAULT_PROMPT_LOCALE,
  PROMPT_LOCALES,
  localizedText,
  type LocalizedText,
  type PromptLocale
} from "./prompt-locale-constants";

/**
 * Language of the agent system prompts. Main resolves it from the app
 * language setting ("auto" follows the system) and sends it with each run.
 */
export const PromptLocaleSchema = z.enum(PROMPT_LOCALES);

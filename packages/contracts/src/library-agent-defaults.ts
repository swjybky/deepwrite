import {
  MATERIAL_LIBRARY_AGENT_SYSTEM_PROMPTS,
  SKILL_LIBRARY_AGENT_SYSTEM_PROMPTS
} from "./agent-prompts/library";
import { DEFAULT_PROMPT_LOCALE } from "./prompt-locale-constants";

/** Built-in library agent prompts in the default prompt language; see `agent-prompts/library.ts`. */
export const DEFAULT_MATERIAL_LIBRARY_AGENT_SYSTEM_PROMPT =
  MATERIAL_LIBRARY_AGENT_SYSTEM_PROMPTS[DEFAULT_PROMPT_LOCALE];

export const DEFAULT_SKILL_LIBRARY_AGENT_SYSTEM_PROMPT =
  SKILL_LIBRARY_AGENT_SYSTEM_PROMPTS[DEFAULT_PROMPT_LOCALE];

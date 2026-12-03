/**
 * Zero-Zod prompt locale constants and helper shared across prompts and schemas.
 */
export const PROMPT_LOCALES = ["zh-CN", "en-US"] as const;
export type PromptLocale = (typeof PROMPT_LOCALES)[number];
export const DEFAULT_PROMPT_LOCALE: PromptLocale = "zh-CN";

/** One text per prompt language. */
export type LocalizedText = Readonly<Record<PromptLocale, string>>;

export function localizedText(
  text: LocalizedText,
  locale: PromptLocale | undefined
): string {
  return text[locale ?? DEFAULT_PROMPT_LOCALE];
}

import { z } from "zod";

export const MarketplaceEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(320);
export const MarketplaceEmailCodeInputSchema = z
  .object({
    email: MarketplaceEmailSchema,
    purpose: z.enum(["register", "account", "login", "password-reset"])
  })
  .strict();
export type MarketplaceEmailCodeInput = z.infer<
  typeof MarketplaceEmailCodeInputSchema
>;
export const MarketplaceEmailCodeResultSchema = z
  .object({
    expiresIn: z.number().int().positive().max(3600),
    retryAfter: z.number().int().positive().max(3600)
  })
  .strict();
export type MarketplaceEmailCodeResult = z.infer<
  typeof MarketplaceEmailCodeResultSchema
>;
export const MarketplaceBindEmailInputSchema = z
  .object({
    email: MarketplaceEmailSchema,
    emailCode: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/u)
  })
  .strict();
export type MarketplaceBindEmailInput = z.infer<
  typeof MarketplaceBindEmailInputSchema
>;

export const MarketplaceEmailLoginInputSchema = z
  .object({
    email: MarketplaceEmailSchema,
    emailCode: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/u)
  })
  .strict();
export type MarketplaceEmailLoginInput = z.infer<
  typeof MarketplaceEmailLoginInputSchema
>;

export const MarketplacePasswordResetInputSchema = z
  .object({
    email: MarketplaceEmailSchema,
    emailCode: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/u),
    newPassword: z.string().min(8).max(128)
  })
  .strict();
export type MarketplacePasswordResetInput = z.infer<
  typeof MarketplacePasswordResetInputSchema
>;

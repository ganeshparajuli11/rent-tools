import { z } from "zod";

import { normalisePostcode } from "@/lib/postcode";

/**
 * Shared Zod building blocks. Feature schemas reuse these.
 * Error messages are short and plain so they are easy to read on a phone.
 */

export const emailSchema = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .min(1, { error: "Enter your email address" })
  .max(254, { error: "That email address is too long" })
  .pipe(
    z.email({ error: "Enter a valid email address, like name@example.com" }),
  );

/** Text that must be filled in. `message` is shown when it is empty. */
export const requiredText = (message: string, max = 200) =>
  z
    .string({ error: message })
    .trim()
    .min(1, { error: message })
    .max(max, { error: `Please use ${max} characters or fewer` });

/** Text that may be left empty. Empty becomes null. */
export const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max, { error: `Please use ${max} characters or fewer` })
    .optional()
    .transform((value) => (value ? value : null));

/** Optional email: empty is fine, anything else must look like an email. */
export const optionalEmailSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    const text = value?.trim() ?? "";
    if (!text) return null;
    const result = emailSchema.safeParse(text);
    if (!result.success) {
      ctx.addIssue({
        code: "custom",
        message:
          result.error.issues[0]?.message ?? "Enter a valid email address",
      });
      return z.NEVER;
    }
    return result.data;
  });

/** Optional UK postcode: empty is fine, anything else is normalised. */
export const optionalPostcodeSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    const text = value?.trim() ?? "";
    if (!text) return null;
    const normalised = normalisePostcode(text);
    if (!normalised) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a real UK postcode, like SW1A 1AA",
      });
      return z.NEVER;
    }
    return normalised;
  });

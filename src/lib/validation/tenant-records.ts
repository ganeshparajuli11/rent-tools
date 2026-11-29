import { z } from "zod";

import {
  optionalEmailSchema,
  optionalPostcodeSchema,
  optionalText,
  requiredText,
} from "./common";

/**
 * Shared schema for tenant records (database: tenants), roadmap C2. The
 * SAME schema runs in the browser (React Hook Form) and in server actions.
 *
 * A tenant needs their name. Everything else is optional: collect only
 * what the work needs (PRODUCT_SPEC.md §2). The rent, dates and deposit
 * belong to the tenancy, not to the person (see ./tenants.ts).
 */

export const MAX_TENANT_NOTES = 2000;

/** "Add a tenant" (on its own) and "Edit tenant". */
export const tenantRecordSchema = z.object({
  fullName: requiredText("Enter the tenant's name", 200),
  email: optionalEmailSchema,
  phone: optionalText(40),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(100),
  postcode: optionalPostcodeSchema,
  notes: optionalText(MAX_TENANT_NOTES),
});

export type TenantRecordInput = z.input<typeof tenantRecordSchema>;
export type TenantRecordValues = z.output<typeof tenantRecordSchema>;

export const EMPTY_TENANT_RECORD_FORM: TenantRecordInput = {
  fullName: "",
  email: "",
  phone: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  postcode: "",
  notes: "",
};

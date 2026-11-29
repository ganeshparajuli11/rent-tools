"use server";

import { revalidatePath } from "next/cache";

import type { ActionResult } from "@/lib/action-result";
import { idSchema } from "@/lib/validation/homes";
import {
  tenancySchema,
  tenantPlaceSchema,
  tenantSchema,
} from "@/lib/validation/tenants";
import { invalidInput, runAction } from "@/server/run-action";
import * as tenancies from "@/server/tenancies";

/**
 * Server actions for tenancies. Each one:
 *  1. validates input with the shared Zod schema,
 *  2. goes through runAction (src/server/run-action.ts), which checks the
 *     session, applies the rate limiter and runs the data function with the
 *     user's own client (RLS applies). The data function derives the
 *     organisation on the server and writes audit_log.
 */

const TENANT_NOT_FOUND = "We could not find that tenancy.";

function refresh(homeId: string, tenancyId?: string) {
  revalidatePath("/homes");
  revalidatePath(`/homes/${homeId}`);
  if (tenancyId) revalidatePath(`/tenancies/${tenancyId}`);
  // Each tenant's page lists their tenancies.
  revalidatePath("/tenants", "layout");
  // Tenants change what the rent page and the dashboard show.
  revalidatePath("/rent");
  revalidatePath("/dashboard");
}

export async function createTenantAction(
  place: unknown,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const where = tenantPlaceSchema.safeParse(place);
  if (!where.success) {
    return { ok: false, error: "We could not find that home or room." };
  }
  const parsed = tenantSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const result = await runAction("tenants", "createTenant", (ctx) =>
    tenancies.createTenant(ctx, where.data, parsed.data),
  );
  if (result.ok) refresh(where.data.homeId, result.data.id);
  return result;
}

export async function updateTenantAction(
  id: unknown,
  input: unknown,
): Promise<ActionResult> {
  const tenantId = idSchema.safeParse(id);
  if (!tenantId.success) return { ok: false, error: TENANT_NOT_FOUND };
  const parsed = tenancySchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const result = await runAction("tenants", "updateTenant", (ctx) =>
    tenancies.updateTenant(ctx, tenantId.data, parsed.data),
  );
  if (!result.ok) return result;
  refresh(result.data.homeId, tenantId.data);
  return { ok: true, data: undefined };
}

export async function moveTenantOutAction(
  id: unknown,
): Promise<ActionResult<{ name: string }>> {
  const tenantId = idSchema.safeParse(id);
  if (!tenantId.success) return { ok: false, error: TENANT_NOT_FOUND };

  const result = await runAction("tenants", "moveTenantOut", (ctx) =>
    tenancies.moveTenantOut(ctx, tenantId.data),
  );
  if (!result.ok) return result;
  refresh(result.data.homeId, tenantId.data);
  return { ok: true, data: { name: result.data.name } };
}

export async function undoMoveTenantOutAction(
  id: unknown,
): Promise<ActionResult<{ name: string }>> {
  const tenantId = idSchema.safeParse(id);
  if (!tenantId.success) return { ok: false, error: TENANT_NOT_FOUND };

  const result = await runAction("tenants", "undoMoveTenantOut", (ctx) =>
    tenancies.undoMoveTenantOut(ctx, tenantId.data),
  );
  if (!result.ok) return result;
  refresh(result.data.homeId, tenantId.data);
  return { ok: true, data: { name: result.data.name } };
}

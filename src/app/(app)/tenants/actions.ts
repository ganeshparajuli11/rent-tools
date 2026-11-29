"use server";

import { revalidatePath } from "next/cache";

import type { ActionResult } from "@/lib/action-result";
import { removeTenantDetailsSchema } from "@/lib/validation/data-rights";
import { idSchema } from "@/lib/validation/homes";
import { tenantRecordSchema } from "@/lib/validation/tenant-records";
import type { Ctx } from "@/server/context";
import { invalidInput, runAction } from "@/server/run-action";
import * as tenants from "@/server/tenants";

/**
 * Server actions for tenant records (roadmap C2). Each one:
 *  1. validates input with the shared Zod schema,
 *  2. goes through runAction (src/server/run-action.ts), which checks the
 *     session, applies the rate limiter and runs the data function with the
 *     user's own client (RLS applies). The data function derives the
 *     organisation on the server, checks the role and writes audit_log.
 */

const run = <T>(name: string, fn: (ctx: Ctx) => Promise<T>) =>
  runAction("tenants", name, fn);

const NOT_FOUND = "We could not find that tenant.";

function refreshTenants(tenantId?: string, homeIds: string[] = []) {
  revalidatePath("/tenants");
  if (tenantId) revalidatePath(`/tenants/${tenantId}`);
  for (const homeId of homeIds) revalidatePath(`/homes/${homeId}`);
  if (homeIds.length > 0) {
    // Their name shows on their tenancies, the rent page and Today.
    revalidatePath("/tenancies", "layout");
    revalidatePath("/rent");
    revalidatePath("/dashboard");
  }
}

export async function createTenantRecordAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = tenantRecordSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const result = await run("createTenantRecord", (ctx) =>
    tenants.createTenantRecord(ctx, parsed.data),
  );
  if (result.ok) refreshTenants(result.data.id);
  return result;
}

export async function updateTenantRecordAction(
  id: unknown,
  input: unknown,
): Promise<ActionResult> {
  const tenantId = idSchema.safeParse(id);
  if (!tenantId.success) return { ok: false, error: NOT_FOUND };
  const parsed = tenantRecordSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const result = await run("updateTenantRecord", (ctx) =>
    tenants.updateTenantRecord(ctx, tenantId.data, parsed.data),
  );
  if (!result.ok) return result;
  refreshTenants(tenantId.data, result.data.homeIds);
  return { ok: true, data: undefined };
}

export async function archiveTenantRecordAction(
  id: unknown,
): Promise<ActionResult<{ name: string }>> {
  return setTenantArchived(id, true);
}

export async function restoreTenantRecordAction(
  id: unknown,
): Promise<ActionResult<{ name: string }>> {
  return setTenantArchived(id, false);
}

async function setTenantArchived(
  id: unknown,
  archived: boolean,
): Promise<ActionResult<{ name: string }>> {
  const tenantId = idSchema.safeParse(id);
  if (!tenantId.success) return { ok: false, error: NOT_FOUND };

  const result = await run(
    archived ? "archiveTenantRecord" : "restoreTenantRecord",
    (ctx) => tenants.setTenantArchived(ctx, tenantId.data, archived),
  );
  if (result.ok) refreshTenants(tenantId.data);
  return result;
}

/**
 * Removes a past tenant's personal details for good (owners only). There is
 * no Undo, so the browser must send `confirm: true`.
 */
export async function removeTenantDetailsAction(
  input: unknown,
): Promise<ActionResult<{ alreadyRemoved: boolean }>> {
  const parsed = removeTenantDetailsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? NOT_FOUND,
    };
  }

  const result = await run("removeTenantDetails", (ctx) =>
    tenants.removeTenantDetails(ctx, parsed.data.tenantId),
  );
  if (!result.ok) return result;
  refreshTenants(parsed.data.tenantId, result.data.homeIds);
  return { ok: true, data: { alreadyRemoved: result.data.alreadyRemoved } };
}

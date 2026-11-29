import "server-only";

import { todayInLondon } from "@/lib/dates";
import { oneLineAddress } from "@/lib/owners";
import {
  filledTenantFields,
  placeName,
  tenancyStatus,
  type TenancyStatus,
} from "@/lib/tenants";
import { REMOVED_TENANT_NAME } from "@/lib/validation/data-rights";
import type { TenantRecordValues } from "@/lib/validation/tenant-records";

import {
  type Ctx,
  getOrganisationId,
  NOT_FOUND,
  requireRole,
  UserFacingError,
  writeAudit,
} from "./context";

/**
 * Tenant records (database: tenants), roadmap C2: the people who rent a
 * home or a room, kept once per organisation and linked to each of their
 * tenancies through tenancy_tenants (D-1, D-7). Adding someone to a home
 * is in src/server/tenancies.ts.
 *
 * Every function takes the signed-in user's own Supabase client, so RLS
 * applies. Writes also filter by the organisation looked up on the server
 * and check the role first. Tenants are archived, never deleted. The audit
 * log records what happened and to which record, never names or contact
 * details.
 *
 * A database trigger copies the lead tenant's name, phone and email onto
 * their tenancies (the old columns), so a change here shows on the rent
 * page, Today and in downloads straight away.
 */

export const TENANTS_PAGE_SIZE = 20;

/** How many tenants the "Someone already in your list" picker offers. */
export const TENANT_OPTIONS_LIMIT = 200;

export type TenantPlaceSummary = {
  tenancyId: string;
  place: string;
  homeId: string;
  rentPence: number;
  status: TenancyStatus;
  startDate: string;
};

export type TenantListItem = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  archived: boolean;
  detailsRemoved: boolean;
  tenancyCount: number;
  /** Where they live now (or will soon), if anywhere. */
  current: TenantPlaceSummary | null;
};

export type TenantTenancy = {
  id: string;
  homeId: string;
  homeName: string;
  place: string;
  rentPence: number;
  dueDay: number;
  startDate: string;
  endDate: string | null;
  status: TenancyStatus;
  isLead: boolean;
};

export type TenantDetail = {
  id: string;
  name: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  postcode: string | null;
  address: string;
  notes: string | null;
  archived: boolean;
  detailsRemoved: boolean;
  /** Current and upcoming first, then past tenancies, newest first. */
  tenancies: TenantTenancy[];
};

export type TenantOption = { id: string; name: string };

type TenancyRow = {
  id: string;
  property_id: string;
  rent_pence: number;
  due_day: number;
  start_date: string;
  end_date: string | null;
  properties: { name: string } | null;
  rooms: { name: string } | null;
};

const STATUS_ORDER: Record<TenancyStatus, number> = {
  current: 0,
  upcoming: 1,
  ended: 2,
};

function toTenancies(
  links: { is_lead: boolean; tenancies: TenancyRow | null }[],
  today: string,
): TenantTenancy[] {
  return links
    .flatMap((link) => {
      const t = link.tenancies;
      if (!t) return [];
      const homeName = t.properties?.name ?? "A home";
      return [
        {
          id: t.id,
          homeId: t.property_id,
          homeName,
          place: placeName({ name: homeName }, t.rooms),
          rentPence: t.rent_pence,
          dueDay: t.due_day,
          startDate: t.start_date,
          endDate: t.end_date,
          status: tenancyStatus(
            { startDate: t.start_date, endDate: t.end_date },
            today,
          ),
          isLead: link.is_lead,
        },
      ];
    })
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        b.startDate.localeCompare(a.startDate),
    );
}

function rowFrom(values: TenantRecordValues) {
  return {
    full_name: values.fullName,
    email: values.email,
    phone: values.phone,
    address_line1: values.addressLine1,
    address_line2: values.addressLine2,
    city: values.city,
    postcode: values.postcode,
    notes: values.notes,
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listTenants(
  ctx: Ctx,
  { page, archived }: { page: number; archived: boolean },
) {
  const organisationId = await getOrganisationId(ctx);
  const from = (page - 1) * TENANTS_PAGE_SIZE;

  // One query: the tenants on this page with their tenancies (to show
  // where each one lives now and how many tenancies they have had).
  let query = ctx.supabase
    .from("tenants")
    .select(
      "id, full_name, email, phone, archived_at, details_removed_at, tenancy_tenants(is_lead, tenancies(id, property_id, rent_pence, due_day, start_date, end_date, properties(name), rooms(name)))",
      { count: "exact" },
    )
    .eq("organisation_id", organisationId);
  query = archived
    ? query.not("archived_at", "is", null)
    : query.is("archived_at", null);

  const { data, count, error } = await query
    .order("full_name", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + TENANTS_PAGE_SIZE - 1);
  if (error) throw error;

  const today = todayInLondon();
  const tenants: TenantListItem[] = (data ?? []).map((row) => {
    const tenancies = toTenancies(row.tenancy_tenants, today);
    const now = tenancies.find((t) => t.status !== "ended");
    return {
      id: row.id,
      name: row.full_name,
      email: row.email,
      phone: row.phone,
      archived: row.archived_at !== null,
      detailsRemoved: row.details_removed_at !== null,
      tenancyCount: tenancies.length,
      current: now
        ? {
            tenancyId: now.id,
            place: now.place,
            homeId: now.homeId,
            rentPence: now.rentPence,
            status: now.status,
            startDate: now.startDate,
          }
        : null,
    };
  });

  const total = count ?? tenants.length;
  return {
    tenants,
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / TENANTS_PAGE_SIZE)),
  };
}

export async function getTenantRecord(
  ctx: Ctx,
  id: string,
): Promise<TenantDetail | null> {
  const organisationId = await getOrganisationId(ctx);

  const { data, error } = await ctx.supabase
    .from("tenants")
    .select(
      "id, full_name, email, phone, address_line1, address_line2, city, postcode, notes, archived_at, details_removed_at, tenancy_tenants(is_lead, tenancies(id, property_id, rent_pence, due_day, start_date, end_date, properties(name), rooms(name)))",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  return {
    id: data.id,
    name: data.full_name,
    fullName: data.full_name,
    email: data.email,
    phone: data.phone,
    addressLine1: data.address_line1,
    addressLine2: data.address_line2,
    city: data.city,
    postcode: data.postcode,
    address: oneLineAddress([
      data.address_line1,
      data.address_line2,
      data.city,
      data.postcode,
    ]),
    notes: data.notes,
    archived: data.archived_at !== null,
    detailsRemoved: data.details_removed_at !== null,
    tenancies: toTenancies(data.tenancy_tenants, todayInLondon()),
  };
}

/** Current tenants for the "Someone already in your list" picker, by name. */
export async function listTenantOptions(ctx: Ctx): Promise<TenantOption[]> {
  const organisationId = await getOrganisationId(ctx);
  const { data, error } = await ctx.supabase
    .from("tenants")
    .select("id, full_name")
    .eq("organisation_id", organisationId)
    .is("archived_at", null)
    .is("details_removed_at", null)
    .order("full_name", { ascending: true })
    .order("id", { ascending: true })
    .limit(TENANT_OPTIONS_LIMIT);
  if (error) throw error;
  return (data ?? []).map((row) => ({ id: row.id, name: row.full_name }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** "Add a tenant" on its own: the person, without a home yet. */
export async function createTenantRecord(ctx: Ctx, values: TenantRecordValues) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data, error } = await ctx.supabase
    .from("tenants")
    .insert({ organisation_id: organisationId, ...rowFrom(values) })
    .select("id")
    .single();
  if (error) throw error;

  // Which fields were filled in, never what they say.
  const fields = filledTenantFields(values);
  await writeAudit(ctx, {
    organisationId,
    action: "tenant_record.created",
    table: "tenants",
    recordId: data.id,
    changes: { after: { fields } },
  });

  return { id: data.id };
}

export async function updateTenantRecord(
  ctx: Ctx,
  id: string,
  values: TenantRecordValues,
) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenants")
    .select(
      "full_name, email, phone, address_line1, address_line2, city, postcode, notes, details_removed_at",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);
  if (before.details_removed_at !== null) {
    throw new UserFacingError(
      "Their personal details have been removed, so they cannot be changed.",
    );
  }

  const after = rowFrom(values);
  const changed = (Object.keys(after) as (keyof typeof after)[])
    .filter((key) => (before[key] ?? null) !== (after[key] ?? null))
    .sort();

  const { data, error } = await ctx.supabase
    .from("tenants")
    .update(after)
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .is("details_removed_at", null)
    .select("id, tenancy_tenants(tenancies(property_id))");
  if (error) throw error;
  if (!data.length) throw new UserFacingError(NOT_FOUND);

  await writeAudit(ctx, {
    organisationId,
    action: "tenant_record.updated",
    table: "tenants",
    recordId: id,
    // Which fields changed (their keys only, never what they now say).
    changes: { changed },
  });

  return { homeIds: homeIdsOf(data[0]!.tenancy_tenants) };
}

/**
 * Archive (or bring back) a tenant. Someone who still lives in a home, or
 * is about to move in, cannot be archived. Someone whose details were
 * removed stays archived.
 */
export async function setTenantArchived(
  ctx: Ctx,
  id: string,
  archived: boolean,
) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenants")
    .select(
      "id, full_name, archived_at, details_removed_at, tenancy_tenants(tenancies(end_date))",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);
  if (archived) {
    const living = before.tenancy_tenants.some(
      (link) => link.tenancies && link.tenancies.end_date === null,
    );
    if (living) {
      throw new UserFacingError(
        "They still live in one of your homes. Mark them as moved out before you archive them.",
      );
    }
  } else if (before.details_removed_at !== null) {
    throw new UserFacingError(
      "Their personal details have been removed, so they stay archived.",
    );
  }

  let query = ctx.supabase
    .from("tenants")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("organisation_id", organisationId);
  query = archived
    ? query.is("archived_at", null)
    : query.not("archived_at", "is", null);

  const { data, error } = await query.select("id");
  if (error) throw error;
  if (!data.length) throw new UserFacingError(NOT_FOUND);

  await writeAudit(ctx, {
    organisationId,
    action: archived ? "tenant_record.archived" : "tenant_record.restored",
    table: "tenants",
    recordId: id,
  });
  return { name: before.full_name };
}

// ---------------------------------------------------------------------------
// Data rights: removing a past tenant's personal details
// ---------------------------------------------------------------------------

/**
 * Removes a past tenant's personal details: their name (replaced by
 * REMOVED_TENANT_NAME), phone number, email address, address and notes,
 * and any notes on the payments of their tenancies. The tenancies, rent
 * charges and payment amounts are kept, because the landlord needs them
 * for their accounts; without a name they no longer say who the person
 * was. The database trigger clears the copies on their tenancies too.
 *
 * Only owners can do this, and only once every tenancy of theirs has
 * ended. It cannot be undone, which is why the browser must confirm it
 * first (see removeTenantDetailsSchema). The audit log never held these
 * details, so there is nothing to remove there.
 */
export async function removeTenantDetails(
  ctx: Ctx,
  id: string,
): Promise<{ homeIds: string[]; alreadyRemoved: boolean }> {
  const { organisationId } = await requireRole(ctx, "owner");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenants")
    .select(
      "id, full_name, email, phone, address_line1, address_line2, city, postcode, notes, details_removed_at, tenancy_tenants(tenancies(id, property_id, end_date))",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);

  const tenancies = before.tenancy_tenants.flatMap((link) =>
    link.tenancies ? [link.tenancies] : [],
  );
  if (tenancies.some((tenancy) => tenancy.end_date === null)) {
    throw new UserFacingError(
      "You can only remove the details of a tenant who has moved out. Mark them as moved out first.",
    );
  }
  const homeIds = [...new Set(tenancies.map((t) => t.property_id))];

  // Payment notes first: if this fails, nothing has been changed yet.
  let paymentNotesCleared = 0;
  const tenancyIds = tenancies.map((tenancy) => tenancy.id);
  if (tenancyIds.length > 0) {
    const { data: charges, error: chargesError } = await ctx.supabase
      .from("rent_charges")
      .select("id")
      .eq("organisation_id", organisationId)
      .in("tenancy_id", tenancyIds);
    if (chargesError) throw chargesError;

    const chargeIds = charges.map((charge) => charge.id);
    // In batches, so a tenant of many years never makes an over-long request.
    for (let i = 0; i < chargeIds.length; i += 200) {
      const { data: cleared, error: notesError } = await ctx.supabase
        .from("payments")
        .update({ note: null })
        .eq("organisation_id", organisationId)
        .in("rent_charge_id", chargeIds.slice(i, i + 200))
        .not("note", "is", null)
        .select("id");
      if (notesError) throw notesError;
      paymentNotesCleared += cleared.length;
    }
  }

  if (before.details_removed_at !== null && paymentNotesCleared === 0) {
    return { homeIds, alreadyRemoved: true };
  }

  const removed = {
    name: before.full_name !== REMOVED_TENANT_NAME,
    phone: before.phone !== null,
    email: before.email !== null,
    address: Boolean(
      before.address_line1 ||
      before.address_line2 ||
      before.city ||
      before.postcode,
    ),
    notes: before.notes !== null,
    paymentNotes: paymentNotesCleared,
  };

  const now = new Date().toISOString();
  const { data: updated, error } = await ctx.supabase
    .from("tenants")
    .update({
      full_name: REMOVED_TENANT_NAME,
      email: null,
      phone: null,
      address_line1: null,
      address_line2: null,
      city: null,
      postcode: null,
      notes: null,
      details_removed_at: now,
      archived_at: now,
    })
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .select("id");
  if (error) throw error;
  if (!updated.length) throw new UserFacingError(NOT_FOUND);

  // Which kinds of detail were removed, never the details themselves.
  await writeAudit(ctx, {
    organisationId,
    action: "tenant.personal_details_removed",
    table: "tenants",
    recordId: id,
    changes: { removed },
  });

  return { homeIds, alreadyRemoved: false };
}

// ---------------------------------------------------------------------------
// Helpers (not called by actions directly)
// ---------------------------------------------------------------------------

function homeIdsOf(
  links: { tenancies: { property_id: string } | null }[],
): string[] {
  return [
    ...new Set(
      links.flatMap((link) =>
        link.tenancies ? [link.tenancies.property_id] : [],
      ),
    ),
  ];
}

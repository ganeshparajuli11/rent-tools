import "server-only";

import { laterDate, todayInLondon } from "@/lib/dates";
import { filledTenantFields } from "@/lib/tenants";
import { REMOVED_TENANT_NAME } from "@/lib/validation/data-rights";
import type {
  TenancyValues,
  TenantPlace,
  TenantValues,
} from "@/lib/validation/tenants";

import {
  type Ctx,
  getOrganisationId,
  NOT_FOUND,
  requireRole,
  UserFacingError,
  writeAudit,
} from "./context";
import { ensureRentCharges, type TenancyForCharges } from "./rent-charges";

/**
 * Tenancies: a tenant living in a home or a room (database: tenancies, and
 * tenancy_tenants for who is on it). The people themselves are tenant
 * records (src/server/tenants.ts, roadmap C2); each tenancy has one lead
 * tenant. tenancies.tenant_name, tenant_phone and tenant_email are kept
 * equal to the lead tenant's record by a database trigger until a later
 * clean-up, so the rent page, Today, search and downloads still read them.
 *
 * A tenant is "current" while end_date is empty. A room, or a home let as a
 * whole, has at most one current tenant. This is checked here and, once the
 * migration in docs/PENDING_MIGRATIONS.md is applied, by the database too.
 *
 * Every function takes the signed-in user's own Supabase client, so RLS
 * applies, and writes also filter by the organisation looked up on the
 * server. Nothing is deleted: "moved out" sets end_date and can be undone.
 *
 * Rent changes only ever change `tenancies.rent_pence`. Charges for months
 * already created (`rent_charges`) keep the amount they were made with, so a
 * change affects future months only.
 *
 * Adding a tenant makes their rent charges from the month they moved in to
 * this month. The daily cron job makes each new month's charge after that,
 * and fills in anything that was missed.
 *
 * The audit log records what changed but not names, phone numbers or email
 * addresses, so a tenant's personal data lives in one place only.
 */

const TENANT_NOT_AVAILABLE =
  "We could not find that tenant in your list. Choose another, or add them as a new tenant.";

const ROOM_TAKEN = "This room already has a tenant.";
const HOME_TAKEN = "This home already has a tenant.";
const UNIQUE_VIOLATION = "23505";

export type TenancyTenant = {
  id: string;
  name: string;
  detailsRemoved: boolean;
};

export type TenancyDetail = {
  id: string;
  organisationId: string;
  /** The lead tenant's name, phone and email. */
  name: string;
  phone: string | null;
  email: string | null;
  /** The lead tenant's record (null only if the link is missing). */
  tenant: TenancyTenant | null;
  rentPence: number;
  dueDay: number;
  depositPence: number;
  startDate: string;
  /** Set when the tenant has moved out. */
  endDate: string | null;
  home: { id: string; name: string };
  room: { id: string; name: string } | null;
};

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

/**
 * Makes this tenant's rent charges up to this month (existing ones are left
 * alone). If it fails, the tenant is still saved: the problem is logged and
 * the daily cron job fills in the missing months.
 */
async function makeRentCharges(ctx: Ctx, tenancy: TenancyForCharges) {
  try {
    await ensureRentCharges(ctx.supabase, [tenancy], todayInLondon());
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;
    console.error("[tenants] making rent charges failed", { code });
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getTenancy(
  ctx: Ctx,
  id: string,
): Promise<TenancyDetail | null> {
  const organisationId = await getOrganisationId(ctx);

  // One query: the tenancy with its home, room (if any) and lead tenant.
  const { data, error } = await ctx.supabase
    .from("tenancies")
    .select(
      "id, tenant_name, tenant_phone, tenant_email, rent_pence, due_day, deposit_pence, start_date, end_date, properties(id, name), rooms(id, name), tenancy_tenants(is_lead, tenants(id, full_name, details_removed_at))",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();

  if (error) throw error;
  if (!data || !data.properties) return null;

  const lead = data.tenancy_tenants.find((link) => link.is_lead)?.tenants;

  return {
    id: data.id,
    organisationId,
    name: lead?.full_name ?? data.tenant_name,
    phone: data.tenant_phone,
    email: data.tenant_email,
    tenant: lead
      ? {
          id: lead.id,
          name: lead.full_name,
          detailsRemoved: lead.details_removed_at !== null,
        }
      : null,
    rentPence: data.rent_pence,
    dueDay: data.due_day,
    depositPence: data.deposit_pence,
    startDate: data.start_date,
    endDate: data.end_date,
    home: { id: data.properties.id, name: data.properties.name },
    room: data.rooms ? { id: data.rooms.id, name: data.rooms.name } : null,
  };
}

/** Old `/tenants/<tenancy id>` links: the tenancy's id, if it is one. */
export async function findTenancyId(
  ctx: Ctx,
  id: string,
): Promise<string | null> {
  const organisationId = await getOrganisationId(ctx);
  const { data, error } = await ctx.supabase
    .from("tenancies")
    .select("id")
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** True when the room (or the whole home, for roomId null) has a current tenant. */
async function placeIsTaken(
  ctx: Ctx,
  organisationId: string,
  place: { homeId: string; roomId: string | null },
  exceptTenancyId?: string,
): Promise<boolean> {
  let query = ctx.supabase
    .from("tenancies")
    .select("id")
    .eq("organisation_id", organisationId)
    .eq("property_id", place.homeId)
    .is("end_date", null);
  query = place.roomId
    ? query.eq("room_id", place.roomId)
    : query.is("room_id", null);
  if (exceptTenancyId) query = query.neq("id", exceptTenancyId);

  const { data, error } = await query.limit(1);
  if (error) throw error;
  return data.length > 0;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function createTenant(
  ctx: Ctx,
  place: TenantPlace,
  values: TenantValues,
) {
  const { organisationId } = await requireRole(ctx, "manager");

  // One query: the home, its rooms and its current tenants.
  const { data: home, error } = await ctx.supabase
    .from("properties")
    .select(
      "id, archived_at, rooms(id, archived_at), tenancies(id, room_id, end_date)",
    )
    .eq("id", place.homeId)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  if (!home) throw new UserFacingError(NOT_FOUND);
  if (home.archived_at !== null) {
    throw new UserFacingError(
      "This home is archived. Bring it back before you add a tenant.",
    );
  }

  const activeRooms = home.rooms.filter((room) => room.archived_at === null);
  const current = home.tenancies.filter((t) => t.end_date === null);

  if (place.roomId) {
    if (!activeRooms.some((room) => room.id === place.roomId)) {
      throw new UserFacingError(NOT_FOUND);
    }
    if (current.some((t) => t.room_id === place.roomId)) {
      throw new UserFacingError(ROOM_TAKEN);
    }
    if (current.some((t) => t.room_id === null)) {
      throw new UserFacingError(HOME_TAKEN);
    }
  } else {
    if (activeRooms.length > 0) {
      throw new UserFacingError(
        "This home is let by the room. Choose a room for this tenant.",
      );
    }
    if (current.length > 0) throw new UserFacingError(HOME_TAKEN);
  }

  // The person: someone already in the tenants list, or a new record.
  const person = await tenantForTenancy(ctx, organisationId, values.tenant);

  const { data: tenancy, error: insertError } = await ctx.supabase
    .from("tenancies")
    .insert({
      organisation_id: organisationId,
      property_id: place.homeId,
      room_id: place.roomId,
      tenant_name: person.name,
      tenant_phone: person.phone,
      tenant_email: person.email,
      rent_pence: values.rentPence,
      due_day: values.dueDay,
      deposit_pence: values.depositPence,
      start_date: values.startDate,
    })
    .select("id")
    .single();
  if (insertError) {
    // Two people adding a tenant to the same place at the same moment.
    if (isUniqueViolation(insertError)) {
      throw new UserFacingError(place.roomId ? ROOM_TAKEN : HOME_TAKEN);
    }
    throw insertError;
  }

  // They are the lead tenant (D-1). If this fails the tenancy is still
  // saved and shows their name; the problem is logged.
  const { error: linkError } = await ctx.supabase
    .from("tenancy_tenants")
    .insert({
      organisation_id: organisationId,
      tenancy_id: tenancy.id,
      tenant_id: person.id,
      is_lead: true,
      created_by: ctx.userId,
    });
  if (linkError) {
    console.error("[tenants] linking the tenant record failed", {
      code: linkError.code,
    });
  }

  // Rent from the month they moved in to this month.
  const newTenantRecord = values.tenant.kind === "new";
  const tenantId = person.id;
  await makeRentCharges(ctx, {
    id: tenancy.id,
    organisation_id: organisationId,
    rent_pence: values.rentPence,
    due_day: values.dueDay,
    start_date: values.startDate,
    end_date: null,
  });

  await writeAudit(ctx, {
    organisationId,
    action: "tenant.created",
    table: "tenancies",
    recordId: tenancy.id,
    changes: {
      after: {
        propertyId: place.homeId,
        roomId: place.roomId,
        tenantId,
        newTenantRecord,
        rentPence: values.rentPence,
        dueDay: values.dueDay,
        depositPence: values.depositPence,
        startDate: values.startDate,
      },
    },
  });

  return { id: tenancy.id };
}

/**
 * "Edit tenancy": rent, due day, move-in date and deposit. The tenant's
 * name and contact details are changed on their record instead.
 */
export async function updateTenant(
  ctx: Ctx,
  id: string,
  values: TenancyValues,
) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenancies")
    .select(
      "property_id, rent_pence, due_day, deposit_pence, start_date, end_date",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);

  if (before.end_date !== null && values.startDate > before.end_date) {
    throw new UserFacingError(
      "The move-in date must be before the day they moved out.",
    );
  }

  // Only tenancies changes. Existing rent_charges rows keep their amounts,
  // so a new rent applies to future months only.
  const { data: updated, error } = await ctx.supabase
    .from("tenancies")
    .update({
      rent_pence: values.rentPence,
      due_day: values.dueDay,
      deposit_pence: values.depositPence,
      start_date: values.startDate,
    })
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .select("id");
  if (error) throw error;
  if (!updated.length) throw new UserFacingError(NOT_FOUND);

  // An earlier move-in date can mean earlier months now need a charge.
  await makeRentCharges(ctx, {
    id,
    organisation_id: organisationId,
    rent_pence: values.rentPence,
    due_day: values.dueDay,
    start_date: values.startDate,
    end_date: before.end_date,
  });

  await writeAudit(ctx, {
    organisationId,
    action: "tenant.updated",
    table: "tenancies",
    recordId: id,
    changes: {
      before: {
        rentPence: before.rent_pence,
        dueDay: before.due_day,
        depositPence: before.deposit_pence,
        startDate: before.start_date,
      },
      after: {
        rentPence: values.rentPence,
        dueDay: values.dueDay,
        depositPence: values.depositPence,
        startDate: values.startDate,
      },
    },
  });

  return { homeId: before.property_id };
}

/** "Tenant moved out": sets end_date, which frees the room. */
export async function moveTenantOut(ctx: Ctx, id: string) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenancies")
    .select("tenant_name, property_id, start_date, end_date")
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);
  if (before.end_date !== null) {
    throw new UserFacingError("This tenant has already moved out.");
  }

  // Today in London. A tenant who was due to move in later ends on their
  // start date, because a tenancy cannot end before it starts.
  const endDate = laterDate(todayInLondon(), before.start_date);

  const { data, error } = await ctx.supabase
    .from("tenancies")
    .update({ end_date: endDate })
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .is("end_date", null)
    .select("id");
  if (error) throw error;
  if (!data.length) throw new UserFacingError(NOT_FOUND);

  await writeAudit(ctx, {
    organisationId,
    action: "tenant.moved_out",
    table: "tenancies",
    recordId: id,
    changes: { after: { endDate } },
  });

  return { name: before.tenant_name, homeId: before.property_id };
}

/** Undo for "Tenant moved out": clears end_date if the place is still free. */
export async function undoMoveTenantOut(ctx: Ctx, id: string) {
  const { organisationId } = await requireRole(ctx, "manager");

  const { data: before, error: readError } = await ctx.supabase
    .from("tenancies")
    .select(
      "tenant_name, property_id, room_id, rent_pence, due_day, start_date, end_date, tenancy_tenants(is_lead, tenants(archived_at))",
    )
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (readError) throw readError;
  if (!before) throw new UserFacingError(NOT_FOUND);
  if (before.end_date === null) {
    // Already current: nothing to undo.
    return { name: before.tenant_name, homeId: before.property_id };
  }
  if (before.tenant_name === REMOVED_TENANT_NAME) {
    throw new UserFacingError(
      "Their details have been removed, so they cannot move back in. Add them as a new tenant instead.",
    );
  }
  const lead = before.tenancy_tenants.find((link) => link.is_lead)?.tenants;
  if (lead && lead.archived_at !== null) {
    throw new UserFacingError(
      "Their tenant record is archived. Bring them back on their page first.",
    );
  }

  const taken = await placeIsTaken(
    ctx,
    organisationId,
    { homeId: before.property_id, roomId: before.room_id },
    id,
  );
  if (taken) {
    throw new UserFacingError(
      before.room_id
        ? "Someone else has moved into this room since. Mark them as moved out first."
        : "Someone else has moved into this home since. Mark them as moved out first.",
    );
  }

  const { data, error } = await ctx.supabase
    .from("tenancies")
    .update({ end_date: null })
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .not("end_date", "is", null)
    .select("id");
  if (error) {
    if (isUniqueViolation(error)) {
      throw new UserFacingError(before.room_id ? ROOM_TAKEN : HOME_TAKEN);
    }
    throw error;
  }
  if (!data.length) throw new UserFacingError(NOT_FOUND);

  // They are a tenant again, so months since they "moved out" need a charge.
  await makeRentCharges(ctx, {
    id,
    organisation_id: organisationId,
    rent_pence: before.rent_pence,
    due_day: before.due_day,
    start_date: before.start_date,
    end_date: null,
  });

  await writeAudit(ctx, {
    organisationId,
    action: "tenant.move_out_undone",
    table: "tenancies",
    recordId: id,
    changes: { before: { endDate: before.end_date } },
  });

  return { name: before.tenant_name, homeId: before.property_id };
}

// ---------------------------------------------------------------------------
// Helpers (not called by actions directly)
// ---------------------------------------------------------------------------

type PersonForTenancy = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
};

/**
 * The tenant record for a new tenancy: an existing one (current, with
 * details, in this organisation), or a new record made from the typed
 * details. Writes the audit_log row for a new record.
 */
async function tenantForTenancy(
  ctx: Ctx,
  organisationId: string,
  tenant: TenantValues["tenant"],
): Promise<PersonForTenancy> {
  if (tenant.kind === "existing") {
    const { data, error } = await ctx.supabase
      .from("tenants")
      .select("id, full_name, phone, email, archived_at, details_removed_at")
      .eq("id", tenant.id)
      .eq("organisation_id", organisationId)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.details_removed_at !== null) {
      throw new UserFacingError(TENANT_NOT_AVAILABLE);
    }
    if (data.archived_at !== null) {
      throw new UserFacingError(
        "This tenant is archived. Bring them back on their page first.",
      );
    }
    return {
      id: data.id,
      name: data.full_name,
      phone: data.phone,
      email: data.email,
    };
  }

  const { data, error } = await ctx.supabase
    .from("tenants")
    .insert({
      organisation_id: organisationId,
      full_name: tenant.name,
      phone: tenant.phone,
      email: tenant.email,
    })
    .select("id")
    .single();
  if (error) throw error;

  // Which fields were filled in, never what they say.
  const fields = filledTenantFields({
    fullName: tenant.name,
    phone: tenant.phone,
    email: tenant.email,
  });
  await writeAudit(ctx, {
    organisationId,
    action: "tenant_record.created",
    table: "tenants",
    recordId: data.id,
    changes: { after: { fields } },
  });

  return {
    id: data.id,
    name: tenant.name,
    phone: tenant.phone,
    email: tenant.email,
  };
}

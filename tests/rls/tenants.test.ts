/**
 * Tenant records and who is on each tenancy (roadmap C2), in two
 * organisations and every role. Runs against the Supabase project in
 * .env.local (use your DEV project, never production).
 *
 *   pnpm test:rls
 *
 * Organisation X has one person in every role; organisation Y has an
 * owner. The service role key is used ONLY to create the throwaway users,
 * add the extra memberships and clean up. Every check runs through each
 * person's own session, so row-level security decides, and through the
 * server data functions, so requireRole is checked too.
 */
import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { roleTooLowMessage, type Role } from "@/lib/roles";
import type { Database } from "@/lib/supabase/database.types";
import { REMOVED_TENANT_NAME } from "@/lib/validation/data-rights";
import type { TenantRecordValues } from "@/lib/validation/tenant-records";
import type { TenantValues } from "@/lib/validation/tenants";
import type { Ctx } from "@/server/context";
import * as tenancies from "@/server/tenancies";
import * as tenants from "@/server/tenants";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !publishableKey || !serviceRoleKey) {
  throw new Error(
    "RLS test needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY " +
      "and SUPABASE_SERVICE_ROLE_KEY in .env.local (dev project only).",
  );
}

const clientOptions = {
  auth: { persistSession: false, autoRefreshToken: false },
} as const;

// Test-only admin client. Never import this pattern into app code.
const admin = createClient<Database>(url, serviceRoleKey, clientOptions);
const anon = createClient<Database>(url, publishableKey, clientOptions);

const runId = randomUUID().slice(0, 8);
const createdUserIds: string[] = [];
const createdOrgIds: string[] = [];

type Person = {
  role: Role;
  userId: string;
  client: SupabaseClient<Database>;
  ctx: Ctx;
};

function must<T>(
  result: { data: T; error: unknown },
  what: string,
): NonNullable<T> {
  if (result.error || result.data === null || result.data === undefined) {
    throw new Error(`${what} failed: ${JSON.stringify(result.error)}`);
  }
  return result.data as NonNullable<T>;
}

async function signedInUser(label: string) {
  const email = `rls-tenants-${runId}-${label}@example.com`;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: `Tester ${label} Example` },
  });
  if (created.error || !created.data.user) {
    throw new Error(`create user ${label} failed: ${created.error?.message}`);
  }
  const userId = created.data.user.id;
  createdUserIds.push(userId);

  const link = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (link.error || !link.data.properties) {
    throw new Error(`generate link ${label} failed: ${link.error?.message}`);
  }
  const client = createClient<Database>(url!, publishableKey!, clientOptions);
  must(
    await client.auth.verifyOtp({
      type: "email",
      token_hash: link.data.properties.hashed_token,
    }),
    `sign in ${label}`,
  );
  return { userId, client };
}

/** An organisation with an owner (set up as /setup does) and other roles. */
async function organisationWith(name: string, others: Role[]) {
  const owner = await signedInUser(`${name}-owner`);
  const orgId = must(
    await owner.client.rpc("create_organisation", {
      org_name: `Tenants test ${runId} ${name}`,
      org_account_type: "property_manager",
      org_contact_email: `contact-${name}@example.com`,
      creator_full_name: `Tester ${name} Owner`,
    }),
    `set up ${name}`,
  );
  createdOrgIds.push(orgId);

  const people: Partial<Record<Role, Person>> = {};
  const add = (
    role: Role,
    user: { userId: string; client: SupabaseClient<Database> },
  ) => {
    people[role] = {
      role,
      userId: user.userId,
      client: user.client,
      ctx: {
        supabase: user.client as unknown as Ctx["supabase"],
        userId: user.userId,
      },
    };
  };
  add("owner", owner);
  for (const role of others) {
    const user = await signedInUser(`${name}-${role}`);
    must(
      await admin
        .from("memberships")
        .insert({ user_id: user.userId, organisation_id: orgId, role })
        .select("id")
        .single(),
      `add ${name} ${role}`,
    );
    add(role, user);
  }
  return { orgId, people };
}

const ROLES_IN_ORDER: Role[] = ["owner", "admin", "manager", "staff"];
const CAN_MANAGE: Record<Role, boolean> = {
  owner: true,
  admin: true,
  manager: true,
  staff: false,
};

type Org = Awaited<ReturnType<typeof organisationWith>>;
let X: Org;
let Y: Org;
let homeX: string;
let homeY: string;
let tenantX: string;
let tenantY: string;
let tenancyX: string;
let tenancyY: string;

const person = (org: Org, role: Role) => org.people[role]!;

const TENANT_NAME = `Taylor Example ${runId}`;

const recordValues = (fullName: string): TenantRecordValues => ({
  fullName,
  email: "taylor@example.com",
  phone: "07700 900123",
  addressLine1: null,
  addressLine2: null,
  city: null,
  postcode: null,
  notes: null,
});

const tenancyValues = (
  tenant: TenantValues["tenant"],
  startDate = "2026-11-01",
): TenantValues => ({
  tenant,
  rentPence: 55_000,
  dueDay: 1,
  startDate,
  depositPence: 0,
});

beforeAll(async () => {
  X = await organisationWith("x", ["admin", "manager", "staff"]);
  Y = await organisationWith("y", []);

  const addHome = async (org: Org, name: string) =>
    must(
      await person(org, "owner")
        .client.from("properties")
        .insert({ organisation_id: org.orgId, name })
        .select("id")
        .single(),
      `add ${name}`,
    ).id;
  homeX = await addHome(X, "Sample House 01");
  homeY = await addHome(Y, "Sample House 02");

  // A new tenant, added to a home the way the app does it.
  tenancyX = (
    await tenancies.createTenant(
      person(X, "manager").ctx,
      { homeId: homeX, roomId: null },
      tenancyValues({
        kind: "new",
        name: TENANT_NAME,
        phone: "07700 900123",
        email: "taylor@example.com",
      }),
    )
  ).id;
  tenantX = (await tenancies.getTenancy(person(X, "manager").ctx, tenancyX))!
    .tenant!.id;

  tenantY = (
    await tenants.createTenantRecord(
      person(Y, "owner").ctx,
      recordValues(`Sam Sample ${runId}`),
    )
  ).id;
  tenancyY = (
    await tenancies.createTenant(
      person(Y, "owner").ctx,
      { homeId: homeY, roomId: null },
      tenancyValues({ kind: "existing", id: tenantY }),
    )
  ).id;
});

afterAll(async () => {
  // Deleting an organisation cascades to everything inside it.
  if (createdOrgIds.length) {
    const { error } = await admin
      .from("organisations")
      .delete()
      .in("id", createdOrgIds);
    if (error) console.error("cleanup: delete organisations failed", error);
  }
  for (const id of createdUserIds) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.error("cleanup: delete user failed", error);
  }
});

describe("tenants: reading", () => {
  it.each(ROLES_IN_ORDER)(
    "%s in X reads X's tenants and links, and nothing of Y's",
    async (role) => {
      const { client } = person(X, role);
      const { data: seen } = await client.from("tenants").select("id");
      expect(seen?.map((t) => t.id)).toContain(tenantX);
      expect(seen?.map((t) => t.id)).not.toContain(tenantY);

      const { data: links } = await client
        .from("tenancy_tenants")
        .select("organisation_id, tenancy_id, tenant_id, is_lead");
      expect(links?.length).toBeGreaterThan(0);
      expect(links?.every((l) => l.organisation_id === X.orgId)).toBe(true);
    },
  );

  it("Y's owner reads nothing of X's, through the table or the server", async () => {
    const { client, ctx } = person(Y, "owner");
    const { data } = await client
      .from("tenants")
      .select("id")
      .eq("organisation_id", X.orgId);
    expect(data).toEqual([]);
    expect(await tenants.getTenantRecord(ctx, tenantX)).toBeNull();
    expect(await tenancies.findTenancyId(ctx, tenancyX)).toBeNull();
  });

  it("signed-out visitors read nothing", async () => {
    const { data: rows } = await anon.from("tenants").select("id");
    expect(rows ?? []).toEqual([]);
    const { data: links } = await anon.from("tenancy_tenants").select("id");
    expect(links ?? []).toEqual([]);
  });

  it("the record page shows their tenancy, and the tenancy shows them", async () => {
    const { ctx } = person(X, "staff");
    const record = await tenants.getTenantRecord(ctx, tenantX);
    expect(record?.name).toBe(TENANT_NAME);
    expect(record?.tenancies.map((t) => t.id)).toEqual([tenancyX]);
    expect(record?.tenancies[0]?.isLead).toBe(true);
    const tenancy = await tenancies.getTenancy(ctx, tenancyX);
    expect(tenancy?.tenant?.id).toBe(tenantX);
    const { tenants: listed } = await tenants.listTenants(ctx, {
      page: 1,
      archived: false,
    });
    expect(listed.find((t) => t.id === tenantX)?.current?.tenancyId).toBe(
      tenancyX,
    );
  });
});

describe("tenants: adding and changing (managers and above)", () => {
  it.each(ROLES_IN_ORDER)("%s", async (role) => {
    const { client } = person(X, role);
    const allowed = CAN_MANAGE[role];

    const added = await client
      .from("tenants")
      .insert({
        organisation_id: X.orgId,
        full_name: `Jordan Sample ${role} ${runId}`,
      })
      .select("id");
    expect(added.error === null, "add tenant").toBe(allowed);

    const changed = await client
      .from("tenants")
      .update({ notes: `checked by ${role}` })
      .eq("id", tenantX)
      .select("id");
    expect(changed.data?.length ?? 0, "change tenant").toBe(allowed ? 1 : 0);
  });

  it("staff get a plain message from the server, and nothing changes", async () => {
    const { ctx } = person(X, "staff");
    const message = roleTooLowMessage("manager");
    await expect(
      tenants.createTenantRecord(ctx, recordValues(`Staff ${runId}`)),
    ).rejects.toThrow(message);
    await expect(
      tenants.updateTenantRecord(ctx, tenantX, recordValues("Changed")),
    ).rejects.toThrow(message);
    await expect(tenants.setTenantArchived(ctx, tenantX, true)).rejects.toThrow(
      message,
    );
    await expect(tenants.removeTenantDetails(ctx, tenantX)).rejects.toThrow(
      roleTooLowMessage("owner"),
    );
    const record = await tenants.getTenantRecord(ctx, tenantX);
    expect(record?.name).toBe(TENANT_NAME);
    expect(record?.archived).toBe(false);
  });

  it("only owners can remove details: admins and managers are refused", async () => {
    for (const role of ["admin", "manager"] as const) {
      await expect(
        tenants.removeTenantDetails(person(X, role).ctx, tenantX),
        role,
      ).rejects.toThrow(roleTooLowMessage("owner"));
    }
  });

  it("nobody can add a tenant to, or change one in, another organisation", async () => {
    const { client, ctx } = person(Y, "owner");
    const spoofed = await client
      .from("tenants")
      .insert({ organisation_id: X.orgId, full_name: "Sneaky" })
      .select("id");
    expect(spoofed.error).not.toBeNull();

    const changed = await client
      .from("tenants")
      .update({ notes: "hacked" })
      .eq("id", tenantX)
      .select("id");
    expect(changed.data ?? []).toEqual([]);

    await expect(
      tenants.updateTenantRecord(ctx, tenantX, recordValues("Hacked")),
    ).rejects.toThrow();
    await expect(
      tenants.setTenantArchived(ctx, tenantX, true),
    ).rejects.toThrow();
    // Y cannot put X's tenant in Y's home.
    await expect(
      tenancies.createTenant(
        ctx,
        { homeId: homeY, roomId: null },
        tenancyValues({ kind: "existing", id: tenantX }),
      ),
    ).rejects.toThrow();
  });

  it("only an owner of the organisation can delete a tenant record", async () => {
    const spare = must(
      await person(X, "manager")
        .client.from("tenants")
        .insert({ organisation_id: X.orgId, full_name: `Spare ${runId}` })
        .select("id")
        .single(),
      "add spare tenant",
    ).id;
    for (const role of ["admin", "manager", "staff"] as const) {
      const { data } = await person(X, role)
        .client.from("tenants")
        .delete()
        .eq("id", spare)
        .select("id");
      expect(data ?? [], role).toEqual([]);
    }
    const { data } = await person(X, "owner")
      .client.from("tenants")
      .delete()
      .eq("id", spare)
      .select("id");
    expect(data).toHaveLength(1);
  });

  it("changing the record changes the name on the tenancy too (trigger)", async () => {
    const { ctx } = person(X, "manager");
    await tenants.updateTenantRecord(ctx, tenantX, {
      ...recordValues(`${TENANT_NAME} Jr`),
      phone: "07700 900456",
    });
    const { data } = await admin
      .from("tenancies")
      .select("tenant_name, tenant_phone, tenant_email")
      .eq("id", tenancyX)
      .single();
    expect(data).toEqual({
      tenant_name: `${TENANT_NAME} Jr`,
      tenant_phone: "07700 900456",
      tenant_email: "taylor@example.com",
    });
    await tenants.updateTenantRecord(ctx, tenantX, recordValues(TENANT_NAME));
  });

  it("the audit log never holds a tenant's name or contact details", async () => {
    const { data } = await person(X, "owner")
      .client.from("audit_log")
      .select("action, changes")
      .in("record_id", [tenantX, tenancyX]);
    const actions = data?.map((row) => row.action);
    expect(actions).toContain("tenant_record.created");
    expect(actions).toContain("tenant_record.updated");
    expect(actions).toContain("tenant.created");
    const text = JSON.stringify(data);
    expect(text).not.toContain("Taylor");
    expect(text).not.toContain("taylor@example.com");
    expect(text).not.toContain("07700");
  });
});

describe("tenants: who is on each tenancy", () => {
  it("staff cannot add links; only owners can remove them", async () => {
    const { client, userId } = person(X, "staff");
    const linked = await client
      .from("tenancy_tenants")
      .insert({
        organisation_id: X.orgId,
        tenancy_id: tenancyX,
        tenant_id: tenantX,
        is_lead: false,
        created_by: userId,
      })
      .select("id");
    expect(linked.error).not.toBeNull();

    for (const role of ["admin", "manager", "staff"] as const) {
      const removed = await person(X, role)
        .client.from("tenancy_tenants")
        .delete()
        .eq("tenancy_id", tenancyX)
        .select("id");
      expect(removed.data ?? [], role).toEqual([]);
    }
  });

  it("links cannot be changed, and a tenancy has one lead tenant", async () => {
    const { client, userId } = person(X, "manager");
    const changed = await client
      .from("tenancy_tenants")
      .update({ is_lead: false })
      .eq("tenancy_id", tenancyX)
      .select("id");
    expect(changed.error).not.toBeNull();

    const spare = must(
      await client
        .from("tenants")
        .insert({ organisation_id: X.orgId, full_name: `Second ${runId}` })
        .select("id")
        .single(),
      "add second tenant",
    ).id;
    const secondLead = await client
      .from("tenancy_tenants")
      .insert({
        organisation_id: X.orgId,
        tenancy_id: tenancyX,
        tenant_id: spare,
        is_lead: true,
        created_by: userId,
      })
      .select("id");
    expect(secondLead.error).not.toBeNull();
  });

  it("a link can never join two organisations, or claim someone else made it", async () => {
    const { client, userId } = person(X, "manager");
    const attempts = [
      // X's tenancy with Y's tenant.
      {
        organisation_id: X.orgId,
        tenancy_id: tenancyX,
        tenant_id: tenantY,
        is_lead: false,
        created_by: userId,
      },
      // Y's tenancy with X's tenant, claimed as Y's.
      {
        organisation_id: Y.orgId,
        tenancy_id: tenancyY,
        tenant_id: tenantX,
        is_lead: false,
        created_by: userId,
      },
      // Made "by" someone else.
      {
        organisation_id: X.orgId,
        tenancy_id: tenancyX,
        tenant_id: tenantX,
        is_lead: false,
        created_by: person(X, "owner").userId,
      },
    ];
    for (const row of attempts) {
      const { error } = await client
        .from("tenancy_tenants")
        .insert(row)
        .select("id");
      expect(error).not.toBeNull();
    }
  });

  it("an archived tenant cannot be added to a home until they are brought back", async () => {
    const { ctx } = person(X, "manager");
    // Someone living in a home cannot be archived.
    await expect(tenants.setTenantArchived(ctx, tenantX, true)).rejects.toThrow(
      "They still live in one of your homes.",
    );

    const spare = (
      await tenants.createTenantRecord(ctx, recordValues(`Kept ${runId}`))
    ).id;
    await tenants.setTenantArchived(ctx, spare, true);
    const options = await tenants.listTenantOptions(ctx);
    expect(options.map((option) => option.id)).not.toContain(spare);

    const secondHome = must(
      await person(X, "manager")
        .client.from("properties")
        .insert({ organisation_id: X.orgId, name: "Sample House 03" })
        .select("id")
        .single(),
      "add second home",
    ).id;
    await expect(
      tenancies.createTenant(
        ctx,
        { homeId: secondHome, roomId: null },
        tenancyValues({ kind: "existing", id: spare }),
      ),
    ).rejects.toThrow("This tenant is archived.");

    await tenants.setTenantArchived(ctx, spare, false);
    const tenancy = await tenancies.createTenant(
      ctx,
      { homeId: secondHome, roomId: null },
      tenancyValues({ kind: "existing", id: spare }),
    );
    const record = await tenants.getTenantRecord(ctx, spare);
    expect(record?.tenancies.map((t) => t.id)).toEqual([tenancy.id]);
  });

  it("an owner removes a past tenant's details; the tenancy keeps its rent", async () => {
    const { ctx } = person(X, "owner");
    const record = (
      await tenants.createTenantRecord(ctx, recordValues(`Leaving ${runId}`))
    ).id;
    const home = must(
      await person(X, "owner")
        .client.from("properties")
        .insert({ organisation_id: X.orgId, name: "Sample House 04" })
        .select("id")
        .single(),
      "add fourth home",
    ).id;
    const tenancy = (
      await tenancies.createTenant(
        ctx,
        { homeId: home, roomId: null },
        tenancyValues({ kind: "existing", id: record }, "2026-01-01"),
      )
    ).id;
    await expect(tenants.removeTenantDetails(ctx, record)).rejects.toThrow(
      "You can only remove the details of a tenant who has moved out.",
    );
    await tenancies.moveTenantOut(ctx, tenancy);

    expect(await tenants.removeTenantDetails(ctx, record)).toMatchObject({
      alreadyRemoved: false,
    });
    const removed = await tenants.getTenantRecord(ctx, record);
    expect(removed).toMatchObject({
      name: REMOVED_TENANT_NAME,
      email: null,
      phone: null,
      archived: true,
      detailsRemoved: true,
    });
    const { data } = await admin
      .from("tenancies")
      .select("tenant_name, tenant_phone, tenant_email, rent_pence")
      .eq("id", tenancy)
      .single();
    expect(data).toEqual({
      tenant_name: REMOVED_TENANT_NAME,
      tenant_phone: null,
      tenant_email: null,
      rent_pence: 55_000,
    });
    await expect(
      tenants.updateTenantRecord(ctx, record, recordValues("Back again")),
    ).rejects.toThrow("Their personal details have been removed");
    await expect(tenancies.undoMoveTenantOut(ctx, tenancy)).rejects.toThrow();
  });
});

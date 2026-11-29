import { MapPinIcon, PencilIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { secondaryActionClass } from "@/components/app/action-classes";
import {
  DataTable,
  DataTableCell,
  DataTableHead,
} from "@/components/app/data-table";
import { FactChip, RecordHeader } from "@/components/app/record-header";
import { SectionCard } from "@/components/app/section-card";
import { StatCard, StatGrid } from "@/components/app/stat-card";
import { StatusPill } from "@/components/app/status-pill";
import { RemoveTenantDetails } from "@/components/tenants/remove-tenant-details";
import {
  ArchiveTenantButton,
  RestoreTenantButton,
} from "@/components/tenants/tenant-archive-buttons";
import { TenancyStatusPill } from "@/components/tenants/tenancy-status-pill";
import { formatDateUK, ordinal } from "@/lib/dates";
import { formatPence } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { tenanciesCountLabel } from "@/lib/tenants";
import { cn } from "@/lib/utils";
import { idSchema } from "@/lib/validation/homes";
import { requireUser } from "@/server/auth";
import { getMembership } from "@/server/context";
import { findTenancyId } from "@/server/tenancies";
import { getTenantRecord } from "@/server/tenants";

export const metadata: Metadata = { title: "Tenant" };

/** One label and value inside a details card. */
function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium break-words">{children}</dd>
    </div>
  );
}

/** A tenant: the person (record page template, docs/DESIGN_SYSTEM.md §3). */
export default async function TenantPage({
  params,
}: PageProps<"/tenants/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const supabase = await createClient();
  const ctx = { supabase, userId: user.id };
  const [tenant, membership] = await Promise.all([
    getTenantRecord(ctx, id),
    getMembership(ctx),
  ]);
  if (!tenant) {
    // Links from before tenant records pointed at the tenancy.
    const tenancyId = await findTenancyId(ctx, id);
    if (tenancyId) redirect(`/tenancies/${tenancyId}`);
    notFound();
  }

  // Staff can look but not change (docs/DESIGN_SYSTEM.md §8).
  const canManage = hasRole(membership.role, "manager");
  const living = tenant.tenancies.filter((t) => t.status !== "ended");
  const now = living[0] ?? null;
  // Only owners can remove details; only once every tenancy has ended.
  const canRemoveDetails =
    !tenant.detailsRemoved &&
    living.length === 0 &&
    hasRole(membership.role, "owner");
  const hasContact = Boolean(tenant.phone || tenant.email || tenant.address);

  return (
    <article className="flex w-full max-w-5xl flex-col gap-6">
      <RecordHeader
        back={{ href: "/tenants", label: "All tenants" }}
        title={tenant.name}
        avatarName={tenant.detailsRemoved ? undefined : tenant.name}
        chips={
          <>
            <FactChip>
              Tenant · {tenanciesCountLabel(tenant.tenancies.length)}
            </FactChip>
            {tenant.archived ? (
              <StatusPill tone="outline">Archived</StatusPill>
            ) : now ? (
              <TenancyStatusPill status={now.status} />
            ) : null}
          </>
        }
        subtitle={now ? now.place : undefined}
        actions={
          canManage && !tenant.detailsRemoved ? (
            <Link
              href={`/tenants/${tenant.id}/edit`}
              className={cn(secondaryActionClass, "w-full sm:w-auto")}
            >
              <PencilIcon aria-hidden="true" className="size-4.5" />
              Edit tenant
            </Link>
          ) : null
        }
      />

      {tenant.detailsRemoved ? (
        <div
          role="status"
          className="rounded-2xl border border-border bg-subtle p-4"
        >
          <p className="text-base font-medium">
            Their personal details have been removed. Their tenancies, rent and
            payments are kept.
          </p>
        </div>
      ) : tenant.archived ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border border-border bg-subtle p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-base font-medium">
            This tenant is archived. They are hidden from your list and cannot
            be added to a home.
          </p>
          {canManage ? <RestoreTenantButton tenantId={tenant.id} /> : null}
        </div>
      ) : null}

      <StatGrid>
        <StatCard
          label="Rent"
          value={now ? formatPence(now.rentPence) : "None"}
          note={now ? "a month" : "not renting from you now"}
        />
        <StatCard
          label="Tenancies"
          value={String(tenant.tenancies.length)}
          note={
            living.length > 0
              ? `${living.length} current or about to start`
              : "all ended"
          }
        />
      </StatGrid>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard id="tenancies" title="Tenancies">
            {tenant.tenancies.length === 0 ? (
              <p className="text-base text-muted-foreground">
                Not in a home yet.
                {canManage && !tenant.archived
                  ? " To start their rent, open a home and choose Add a tenant, then pick them from your list."
                  : null}
              </p>
            ) : (
              <DataTable
                caption="Their tenancies, current first"
                minWidth="38rem"
                className="rounded-2xl"
              >
                <thead>
                  <tr>
                    <DataTableHead>Home</DataTableHead>
                    <DataTableHead align="right">Rent a month</DataTableHead>
                    <DataTableHead>Due</DataTableHead>
                    <DataTableHead>Moved in</DataTableHead>
                    <DataTableHead>Moved out</DataTableHead>
                  </tr>
                </thead>
                <tbody>
                  {tenant.tenancies.map((tenancy) => (
                    <tr key={tenancy.id}>
                      <DataTableHead scope="row">
                        <Link
                          href={`/tenancies/${tenancy.id}`}
                          className="inline-flex min-h-10 items-center hover:underline"
                        >
                          {tenancy.place}
                        </Link>
                      </DataTableHead>
                      <DataTableCell align="right">
                        {formatPence(tenancy.rentPence)}
                      </DataTableCell>
                      <DataTableCell>
                        The {ordinal(tenancy.dueDay)}
                      </DataTableCell>
                      <DataTableCell>
                        {formatDateUK(tenancy.startDate)}
                      </DataTableCell>
                      <DataTableCell>
                        {tenancy.endDate ? (
                          formatDateUK(tenancy.endDate)
                        ) : (
                          <TenancyStatusPill status={tenancy.status} />
                        )}
                      </DataTableCell>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            )}
          </SectionCard>

          {canRemoveDetails ? (
            <section
              aria-labelledby="privacy-heading"
              className="flex flex-col gap-3 rounded-[20px] border border-dashed border-border p-4 sm:p-6"
            >
              <h2
                id="privacy-heading"
                className="text-xl font-semibold tracking-[-0.02em]"
              >
                Their personal details
              </h2>
              <p className="max-w-xl text-base text-muted-foreground">
                If {tenant.name} asks you to delete their details, you can
                remove them here. Their tenancies, rent and payments stay for
                your accounts.
              </p>
              <RemoveTenantDetails
                tenantId={tenant.id}
                tenantName={tenant.name}
              />
            </section>
          ) : null}
        </div>

        <aside className="flex flex-col gap-6">
          <SectionCard id="contact" title="Contact">
            {hasContact ? (
              <dl className="flex flex-col gap-4">
                {tenant.phone ? (
                  <Detail label="Phone">
                    <a
                      href={`tel:${tenant.phone.replace(/\s+/g, "")}`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      {tenant.phone}
                    </a>
                  </Detail>
                ) : null}
                {tenant.email ? (
                  <Detail label="Email">
                    <a
                      href={`mailto:${tenant.email}`}
                      className="inline-flex min-h-11 items-center break-all underline underline-offset-4"
                    >
                      {tenant.email}
                    </a>
                  </Detail>
                ) : null}
                {tenant.address ? (
                  <Detail label="Address">
                    <span className="flex items-start gap-1.5">
                      <MapPinIcon
                        aria-hidden="true"
                        className="mt-1 size-4 shrink-0 text-muted-foreground"
                      />
                      <span>{tenant.address}</span>
                    </span>
                  </Detail>
                ) : null}
              </dl>
            ) : (
              <p className="text-base text-muted-foreground">
                No contact details saved.
              </p>
            )}
          </SectionCard>

          <SectionCard id="notes" title="Notes">
            {tenant.notes ? (
              <p className="text-base whitespace-pre-line">{tenant.notes}</p>
            ) : (
              <p className="text-base text-muted-foreground">No notes.</p>
            )}
          </SectionCard>

          {!tenant.archived && canManage ? (
            <section className="flex flex-col gap-2 rounded-[20px] border border-dashed border-border p-4 sm:p-6">
              {living.length > 0 ? (
                <p className="text-base text-muted-foreground">
                  To archive {tenant.name}, first mark them as moved out on
                  their tenancy.
                </p>
              ) : (
                <>
                  <p className="text-base text-muted-foreground">
                    Not renting from you any more? Archive them to hide them
                    from your list. Their tenancies and rent history are kept.
                  </p>
                  <ArchiveTenantButton
                    tenantId={tenant.id}
                    tenantName={tenant.name}
                  />
                </>
              )}
            </section>
          ) : null}
        </aside>
      </div>
    </article>
  );
}

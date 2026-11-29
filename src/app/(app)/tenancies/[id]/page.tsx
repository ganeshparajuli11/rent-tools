import { PencilIcon, UserIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { secondaryActionClass } from "@/components/app/action-classes";
import { Avatar } from "@/components/app/avatar";
import { FactChip, RecordHeader } from "@/components/app/record-header";
import { SectionCard } from "@/components/app/section-card";
import { TenancyStatusPill } from "@/components/tenants/tenancy-status-pill";
import {
  MoveOutButton,
  UndoMoveOutButton,
} from "@/components/tenants/tenant-move-out-buttons";
import { formatDate, formatDateUK, ordinal, todayInLondon } from "@/lib/dates";
import { formatPence } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { placeName, tenancyStatus } from "@/lib/tenants";
import { cn } from "@/lib/utils";
import { hasRemovedDetails } from "@/lib/validation/data-rights";
import { idSchema } from "@/lib/validation/homes";
import { requireUser } from "@/server/auth";
import { hasRoleAtLeast } from "@/server/context";
import { getTenancy } from "@/server/tenancies";

export const metadata: Metadata = { title: "Tenancy" };

/** One label and value inside a details card. */
function Detail({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5", wide && "sm:col-span-2")}>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium">{children}</dd>
    </div>
  );
}

/**
 * A tenancy: a tenant in a home or a room (record page template,
 * docs/DESIGN_SYSTEM.md §3). The person's own details are on their tenant
 * record (`/tenants/[id]`).
 */
export default async function TenancyPage({
  params,
}: PageProps<"/tenancies/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const supabase = await createClient();
  const ctx = { supabase, userId: user.id };
  const [tenancy, canManage] = await Promise.all([
    getTenancy(ctx, id),
    // Staff can look but not change (docs/DESIGN_SYSTEM.md §8).
    hasRoleAtLeast(ctx, "manager"),
  ]);
  if (!tenancy) notFound();

  const status = tenancyStatus(tenancy, todayInLondon());
  const movedOut = tenancy.endDate !== null;
  const detailsRemoved =
    tenancy.tenant?.detailsRemoved ?? hasRemovedDetails(tenancy);
  const place = placeName(tenancy.home, tenancy.room);

  return (
    <article className="flex w-full max-w-5xl flex-col gap-6">
      <RecordHeader
        back={{
          href: `/homes/${tenancy.home.id}`,
          label: `Back to ${tenancy.home.name}`,
        }}
        title={tenancy.name}
        avatarName={detailsRemoved ? undefined : tenancy.name}
        chips={
          <>
            <FactChip>Tenancy</FactChip>
            <TenancyStatusPill status={status} />
          </>
        }
        subtitle={place}
        actions={
          detailsRemoved || !canManage ? null : (
            <Link
              href={`/tenancies/${tenancy.id}/edit`}
              className={cn(secondaryActionClass, "w-full sm:w-auto")}
            >
              <PencilIcon aria-hidden="true" className="size-4.5" />
              Edit rent and dates
            </Link>
          )
        }
      />

      {tenancy.endDate !== null ? (
        <div
          role="status"
          className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-subtle p-4"
        >
          <p className="text-base font-medium">
            This tenant moved out on {formatDate(tenancy.endDate)}.
          </p>
          {detailsRemoved ? (
            <p className="text-base text-muted-foreground">
              Their personal details have been removed. Their rent and payments
              are kept.
            </p>
          ) : canManage ? (
            <UndoMoveOutButton tenantId={tenancy.id} />
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard id="rent" title="Rent">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label="Rent" wide>
                {formatPence(tenancy.rentPence)} a month, due on the{" "}
                {ordinal(tenancy.dueDay)}
              </Detail>
              <Detail label="Moved in">
                {formatDateUK(tenancy.startDate)}
              </Detail>
              <Detail label="Moved out">
                {tenancy.endDate ? formatDateUK(tenancy.endDate) : "Not yet"}
              </Detail>
              <Detail label="Deposit">
                {tenancy.depositPence > 0
                  ? formatPence(tenancy.depositPence)
                  : "No deposit"}
              </Detail>
            </dl>
          </SectionCard>

          {!movedOut && canManage ? (
            <section className="flex flex-col gap-2 rounded-[20px] border border-dashed border-border p-4 sm:p-6">
              <MoveOutButton tenantId={tenancy.id} tenantName={tenancy.name} />
            </section>
          ) : null}
        </div>

        <aside className="flex flex-col gap-6">
          <SectionCard id="tenant" title="Tenant">
            <div className="flex flex-col gap-4">
              {tenancy.tenant ? (
                <Link
                  href={`/tenants/${tenancy.tenant.id}`}
                  className="flex min-h-11 items-center gap-3 rounded-[10px] hover:underline"
                >
                  {detailsRemoved ? (
                    <span
                      aria-hidden="true"
                      className="flex size-8 items-center justify-center rounded-full bg-subtle text-muted-foreground"
                    >
                      <UserIcon className="size-4.5" />
                    </span>
                  ) : (
                    <Avatar name={tenancy.tenant.name} size="sm" />
                  )}
                  <span className="text-base font-semibold break-words">
                    {tenancy.tenant.name}
                  </span>
                </Link>
              ) : (
                <p className="text-base font-semibold">{tenancy.name}</p>
              )}
              {tenancy.phone || tenancy.email ? (
                <dl className="flex flex-col gap-4">
                  {tenancy.phone ? (
                    <Detail label="Phone">
                      <a
                        href={`tel:${tenancy.phone.replace(/\s+/g, "")}`}
                        className="inline-flex min-h-11 items-center underline underline-offset-4"
                      >
                        {tenancy.phone}
                      </a>
                    </Detail>
                  ) : null}
                  {tenancy.email ? (
                    <Detail label="Email">
                      <a
                        href={`mailto:${tenancy.email}`}
                        className="inline-flex min-h-11 items-center break-all underline underline-offset-4"
                      >
                        {tenancy.email}
                      </a>
                    </Detail>
                  ) : null}
                </dl>
              ) : detailsRemoved ? null : (
                <p className="text-base text-muted-foreground">
                  No phone number or email saved.
                </p>
              )}
              {tenancy.tenant && !detailsRemoved ? (
                <p className="text-[13px] text-muted-foreground">
                  Change their name and contact details on their tenant page.
                </p>
              ) : null}
            </div>
          </SectionCard>
        </aside>
      </div>
    </article>
  );
}

import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";

import { Avatar } from "@/components/app/avatar";
import {
  DataTable,
  DataTableCell,
  DataTableHead,
} from "@/components/app/data-table";
import { StatusPill } from "@/components/app/status-pill";
import { formatPence } from "@/lib/money";
import { tenanciesCountLabel } from "@/lib/tenants";
import type { TenantListItem } from "@/server/tenants";

import { TenancyStatusPill } from "./tenancy-status-pill";

/** "Room 2, Sample House 01", or what to show when they live nowhere now. */
function whereNow(tenant: TenantListItem): string {
  if (tenant.current) return tenant.current.place;
  return tenant.tenancyCount > 0 ? "Moved out" : "Not in a home yet";
}

/** Tenants as a table, shown on wide screens. Phones and tablets get cards. */
export function TenantsTable({ tenants }: { tenants: TenantListItem[] }) {
  return (
    <DataTable caption="Your tenants. Choose a name to open their record.">
      <thead>
        <tr>
          <DataTableHead>Tenant</DataTableHead>
          <DataTableHead>Lives in</DataTableHead>
          <DataTableHead>Phone</DataTableHead>
          <DataTableHead>Email</DataTableHead>
          <DataTableHead align="right">Rent a month</DataTableHead>
        </tr>
      </thead>
      <tbody>
        {tenants.map((tenant) => (
          <tr key={tenant.id}>
            <DataTableHead scope="row">
              <span className="flex items-center gap-3">
                <Avatar name={tenant.name} size="sm" />
                <span className="flex min-w-0 flex-col">
                  <Link
                    href={`/tenants/${tenant.id}`}
                    className="inline-flex min-h-10 items-center font-semibold break-words hover:underline"
                  >
                    {tenant.name}
                  </Link>
                  <span className="text-[13px] font-normal text-muted-foreground">
                    {tenanciesCountLabel(tenant.tenancyCount)}
                  </span>
                </span>
                {tenant.archived ? (
                  <StatusPill tone="outline">Archived</StatusPill>
                ) : null}
              </span>
            </DataTableHead>
            <DataTableCell>
              <span className="flex flex-col items-start gap-1">
                <span>{whereNow(tenant)}</span>
                {tenant.current ? (
                  <TenancyStatusPill status={tenant.current.status} />
                ) : null}
              </span>
            </DataTableCell>
            <DataTableCell>{tenant.phone ?? "—"}</DataTableCell>
            <DataTableCell className="break-all">
              {tenant.email ?? "—"}
            </DataTableCell>
            <DataTableCell align="right">
              {tenant.current ? formatPence(tenant.current.rentPence) : "—"}
            </DataTableCell>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

/** One tenant as a card, for phones and tablets. The whole card is a link. */
export function TenantCard({ tenant }: { tenant: TenantListItem }) {
  return (
    <Link
      href={`/tenants/${tenant.id}`}
      className="flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-surface p-4 transition-colors hover:bg-canvas"
    >
      <Avatar name={tenant.name} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold break-words">
            {tenant.name}
          </span>
          {tenant.archived ? (
            <StatusPill tone="outline">Archived</StatusPill>
          ) : tenant.current ? (
            <TenancyStatusPill status={tenant.current.status} />
          ) : null}
        </span>
        <span className="text-sm text-muted-foreground">
          {whereNow(tenant)}
          {tenant.current
            ? ` · ${formatPence(tenant.current.rentPence)} a month`
            : ""}
        </span>
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="size-5 flex-none text-muted-foreground"
      />
    </Link>
  );
}

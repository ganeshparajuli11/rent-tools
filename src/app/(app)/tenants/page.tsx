import { PlusIcon, UserPlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { primaryActionClass } from "@/components/app/action-classes";
import { EmptyState } from "@/components/app/empty-state";
import { FilterTabs } from "@/components/app/filter-tabs";
import { PageHeader } from "@/components/app/page-header";
import { Pagination } from "@/components/app/pagination";
import { TenantCard, TenantsTable } from "@/components/tenants/tenants-list";
import { parsePageNumber } from "@/lib/homes-sort";
import { parseArchivedParam } from "@/lib/owners";
import { createClient } from "@/lib/supabase/server";
import { tenantsListHref } from "@/lib/tenants";
import { cn } from "@/lib/utils";
import { requireUser } from "@/server/auth";
import { hasRoleAtLeast } from "@/server/context";
import { listTenants } from "@/server/tenants";

export const metadata: Metadata = { title: "Tenants" };

/** The Tenants list: people (list page template, docs/DESIGN_SYSTEM.md §3). */
export default async function TenantsPage({
  searchParams,
}: PageProps<"/tenants">) {
  const user = await requireUser();
  const params = await searchParams;
  const page = parsePageNumber(params.page);
  const archived = parseArchivedParam(params.archived);

  const supabase = await createClient();
  const ctx = { supabase, userId: user.id };
  const [{ tenants, total, pageCount }, canAdd] = await Promise.all([
    listTenants(ctx, { page, archived }),
    // Staff can look but not add (docs/DESIGN_SYSTEM.md §8).
    hasRoleAtLeast(ctx, "manager"),
  ]);

  const isEmpty = total === 0 && !archived;

  const addTenant = (
    <Link href="/tenants/new" className={primaryActionClass}>
      <PlusIcon aria-hidden="true" className="size-4.5" />
      Add a tenant
    </Link>
  );

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        title="Tenants"
        count={isEmpty ? undefined : total}
        countLabel={total === 1 ? "tenant" : "tenants"}
        description={
          isEmpty
            ? undefined
            : "The people who rent your homes and rooms, now and before."
        }
        actions={
          isEmpty || !canAdd ? undefined : (
            <span className="hidden sm:inline-flex">{addTenant}</span>
          )
        }
      />

      {isEmpty ? (
        <EmptyState
          icon={<UserPlusIcon />}
          title={canAdd ? "Add your first tenant" : "No tenants yet"}
          description={
            canAdd
              ? "Keep each tenant's details in one place. To start their rent, add them to a home or room from the home's page."
              : "Tenants your organisation adds will show here."
          }
          action={
            canAdd ? (
              <Link
                href="/tenants/new"
                className={cn(primaryActionClass, "w-full sm:w-auto")}
              >
                <PlusIcon aria-hidden="true" className="size-4.5" />
                Add a tenant
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <FilterTabs
            label="Filter tenants"
            tabs={[
              {
                label: "Current",
                href: tenantsListHref({ archived: false }),
                active: !archived,
              },
              {
                label: "Archived",
                href: tenantsListHref({ archived: true }),
                active: archived,
              },
            ]}
          />

          {tenants.length === 0 ? (
            <p className="text-base text-muted-foreground">
              {archived && page === 1
                ? "No archived tenants."
                : "No tenants on this page."}
            </p>
          ) : (
            <>
              {/* Phones and tablets: cards. Each card is one link. */}
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden">
                {tenants.map((tenant) => (
                  <li key={tenant.id}>
                    <TenantCard tenant={tenant} />
                  </li>
                ))}
              </ul>
              {/* Wide screens: a table. */}
              <div className="hidden lg:block">
                <TenantsTable tenants={tenants} />
              </div>
            </>
          )}

          <Pagination
            page={page}
            pageCount={pageCount}
            previousHref={tenantsListHref({ page: page - 1, archived })}
            nextHref={tenantsListHref({ page: page + 1, archived })}
          />
        </>
      )}

      {/* Phone: the main action stays in reach above the bottom bar. */}
      {!isEmpty && canAdd ? (
        <div className="sticky bottom-20 z-30 sm:hidden">
          <Link
            href="/tenants/new"
            className={cn(primaryActionClass, "w-full shadow-lg")}
          >
            <PlusIcon aria-hidden="true" className="size-4.5" />
            Add a tenant
          </Link>
        </div>
      ) : null}
    </section>
  );
}

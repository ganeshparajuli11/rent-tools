import { ChevronLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { RoleNotice } from "@/components/app/role-notice";
import { TenantEditForm } from "@/components/tenants/tenant-edit-form";
import { penceToPoundsInput } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation/homes";
import { requireUser } from "@/server/auth";
import { hasRoleAtLeast } from "@/server/context";
import { getTenancy } from "@/server/tenancies";

export const metadata: Metadata = { title: "Edit tenancy" };

export default async function EditTenancyPage({
  params,
}: PageProps<"/tenancies/[id]/edit">) {
  const user = await requireUser();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const supabase = await createClient();
  const ctx = { supabase, userId: user.id };
  const [tenant, canEdit] = await Promise.all([
    getTenancy(ctx, id),
    hasRoleAtLeast(ctx, "manager"),
  ]);
  if (!tenant) notFound();

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={`/tenancies/${tenant.id}`}
        className="inline-flex min-h-11 items-center gap-1 self-start text-base underline-offset-4 hover:underline"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-5" />
        Back to {tenant.name}
      </Link>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold">Edit rent and dates</h1>
        {tenant.tenant ? (
          <p className="text-base text-muted-foreground">
            To change {tenant.name}&apos;s name or contact details,{" "}
            <Link
              href={`/tenants/${tenant.tenant.id}/edit`}
              className="underline underline-offset-4"
            >
              edit their tenant record
            </Link>
            .
          </p>
        ) : null}
      </div>
      {!canEdit ? (
        <RoleNotice
          min="manager"
          back={{
            href: `/tenancies/${tenant.id}`,
            label: `Back to ${tenant.name}`,
          }}
        />
      ) : (
        <TenantEditForm
          tenantId={tenant.id}
          defaultValues={{
            rent: penceToPoundsInput(tenant.rentPence),
            dueDay: String(tenant.dueDay),
            startDate: tenant.startDate,
            deposit:
              tenant.depositPence > 0
                ? penceToPoundsInput(tenant.depositPence)
                : "",
          }}
        />
      )}
    </div>
  );
}

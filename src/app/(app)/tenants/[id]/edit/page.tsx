import { ChevronLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { RoleNotice } from "@/components/app/role-notice";
import { TenantRecordForm } from "@/components/tenants/tenant-record-form";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation/homes";
import { requireUser } from "@/server/auth";
import { hasRoleAtLeast } from "@/server/context";
import { getTenantRecord } from "@/server/tenants";

export const metadata: Metadata = { title: "Edit tenant" };

export default async function EditTenantRecordPage({
  params,
}: PageProps<"/tenants/[id]/edit">) {
  const user = await requireUser();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const supabase = await createClient();
  const ctx = { supabase, userId: user.id };
  const [tenant, canEdit] = await Promise.all([
    getTenantRecord(ctx, id),
    hasRoleAtLeast(ctx, "manager"),
  ]);
  if (!tenant) notFound();

  const back = {
    href: `/tenants/${tenant.id}`,
    label: `Back to ${tenant.name}`,
  };

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={back.href}
        className="inline-flex min-h-11 items-center gap-1 self-start text-base underline-offset-4 hover:underline"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-5" />
        {back.label}
      </Link>
      <h1 className="text-2xl font-semibold">Edit tenant</h1>
      {tenant.detailsRemoved ? (
        <p className="text-base text-muted-foreground">
          Their personal details have been removed, so there is nothing to edit.
        </p>
      ) : !canEdit ? (
        <RoleNotice min="manager" back={back} />
      ) : (
        <TenantRecordForm
          mode="edit"
          tenantId={tenant.id}
          cancelHref={back.href}
          defaultValues={{
            fullName: tenant.fullName,
            email: tenant.email ?? "",
            phone: tenant.phone ?? "",
            addressLine1: tenant.addressLine1 ?? "",
            addressLine2: tenant.addressLine2 ?? "",
            city: tenant.city ?? "",
            postcode: tenant.postcode ?? "",
            notes: tenant.notes ?? "",
          }}
        />
      )}
    </div>
  );
}

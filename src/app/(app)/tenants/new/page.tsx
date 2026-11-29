import { ChevronLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { RoleNotice } from "@/components/app/role-notice";
import { TenantRecordForm } from "@/components/tenants/tenant-record-form";
import { createClient } from "@/lib/supabase/server";
import { EMPTY_TENANT_RECORD_FORM } from "@/lib/validation/tenant-records";
import { requireUser } from "@/server/auth";
import { hasRoleAtLeast } from "@/server/context";

export const metadata: Metadata = { title: "Add a tenant" };

/**
 * "Add a tenant" on its own: the person's details only. Their rent starts
 * when they are added to a home or room, from the home's page.
 */
export default async function NewTenantRecordPage() {
  const user = await requireUser();
  const ctx = { supabase: await createClient(), userId: user.id };
  const canAdd = await hasRoleAtLeast(ctx, "manager");
  const back = { href: "/tenants", label: "All tenants" };

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={back.href}
        className="inline-flex min-h-11 items-center gap-1 self-start text-base underline-offset-4 hover:underline"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-5" />
        Cancel
      </Link>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold">Add a tenant</h1>
        <p className="text-base text-muted-foreground">
          To start their rent, add them to a home or room from the home&apos;s
          page afterwards.
        </p>
      </div>
      {canAdd ? (
        <TenantRecordForm
          mode="create"
          defaultValues={EMPTY_TENANT_RECORD_FORM}
          cancelHref={back.href}
        />
      ) : (
        <RoleNotice min="manager" back={back} />
      )}
    </div>
  );
}

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  createTenantRecordAction,
  updateTenantRecordAction,
} from "@/app/(app)/tenants/actions";
import {
  applyServerErrors,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import {
  MAX_TENANT_NOTES,
  tenantRecordSchema,
  type TenantRecordInput,
  type TenantRecordValues,
} from "@/lib/validation/tenant-records";

/**
 * "Add a tenant" (the person on their own) and "Edit tenant" (form
 * template, docs/DESIGN_SYSTEM.md §3): one narrow column, labels above
 * inputs, Save and Cancel at the bottom. Rent and dates belong to a
 * tenancy, added from a home.
 */
export function TenantRecordForm({
  mode,
  tenantId,
  defaultValues,
  cancelHref,
}: {
  mode: "create" | "edit";
  /** Required when editing. */
  tenantId?: string;
  defaultValues: TenantRecordInput;
  cancelHref: string;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<TenantRecordInput, unknown, TenantRecordValues>({
    resolver: zodResolver(tenantRecordSchema),
    defaultValues,
    mode: "onTouched",
  });

  const onSubmit = form.handleSubmit(async () => {
    setFormError(null);
    const values = form.getValues();
    if (mode === "edit" && tenantId) {
      const result = await updateTenantRecordAction(tenantId, values);
      if (result.ok) {
        toast.success("Changes saved");
        router.push(`/tenants/${tenantId}`);
        return;
      }
      applyServerErrors(form, result.fieldErrors);
      setFormError(result.error);
      return;
    }

    const result = await createTenantRecordAction(values);
    if (result.ok) {
      toast.success("Tenant added");
      router.push(`/tenants/${result.data.id}`);
      return;
    }
    applyServerErrors(form, result.fieldErrors);
    setFormError(result.error);
  });

  const submitting = form.formState.isSubmitting;

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-10">
      <section aria-labelledby="tenant-who" className="flex flex-col gap-5">
        <h2 id="tenant-who" className="text-xl font-semibold">
          Who is the tenant?
        </h2>
        <TextField
          form={form}
          name="fullName"
          label="Full name"
          autoComplete="off"
        />
        <TextField
          form={form}
          name="phone"
          label="Phone (optional)"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          className="sm:max-w-72"
        />
        <TextField
          form={form}
          name="email"
          label="Email (optional)"
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
        />
      </section>

      <section aria-labelledby="tenant-address" className="flex flex-col gap-5">
        <h2 id="tenant-address" className="text-xl font-semibold">
          Address
        </h2>
        <p className="-mt-2 text-base text-muted-foreground">
          Optional. For example where to reach them after they move out.
        </p>
        <TextField
          form={form}
          name="addressLine1"
          label="Address line 1 (optional)"
          autoComplete="off"
        />
        <TextField
          form={form}
          name="addressLine2"
          label="Address line 2 (optional)"
          autoComplete="off"
        />
        <TextField
          form={form}
          name="city"
          label="Town or city (optional)"
          autoComplete="off"
        />
        <TextField
          form={form}
          name="postcode"
          label="Postcode (optional)"
          autoComplete="off"
          className="sm:max-w-48"
        />
      </section>

      <section aria-labelledby="tenant-notes" className="flex flex-col gap-5">
        <h2 id="tenant-notes" className="text-xl font-semibold">
          Notes
        </h2>
        <TextAreaField
          form={form}
          name="notes"
          label="Notes (optional)"
          hint={`For example the best time to call. Up to ${MAX_TENANT_NOTES.toLocaleString("en-GB")} characters. No bank, ID or health details.`}
        />
      </section>

      {formError ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-base"
        >
          {formError}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          type="submit"
          size="lg"
          className="h-12 w-full px-8 text-base sm:w-auto"
          disabled={submitting}
        >
          {submitting
            ? "Saving…"
            : mode === "edit"
              ? "Save changes"
              : "Save tenant"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 w-full px-8 text-base sm:w-auto"
          disabled={submitting}
          onClick={() => router.push(cancelHref)}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

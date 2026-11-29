"use client";

import { ErrorState } from "@/components/error-state";

export default function TenantsError({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return <ErrorState title="We could not load your tenants" onRetry={retry} />;
}

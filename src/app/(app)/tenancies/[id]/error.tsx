"use client";

import { ErrorState } from "@/components/error-state";

export default function TenancyError({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return <ErrorState title="We could not load this tenancy" onRetry={retry} />;
}

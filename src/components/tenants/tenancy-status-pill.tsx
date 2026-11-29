import { StatusPill, type StatusTone } from "@/components/app/status-pill";
import { type TenancyStatus, tenancyStatusLabel } from "@/lib/tenants";

const TONES: Record<TenancyStatus, StatusTone> = {
  current: "good",
  upcoming: "info",
  ended: "outline",
};

/** "Current", "Moving in" or "Moved out", always with the same colour. */
export function TenancyStatusPill({ status }: { status: TenancyStatus }) {
  return (
    <StatusPill tone={TONES[status]}>{tenancyStatusLabel(status)}</StatusPill>
  );
}

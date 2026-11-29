/**
 * Small helpers for tenant records and tenancies (roadmap C2), shared by
 * the server and the pages. Pure functions, so they are easy to test.
 */

export type TenancyStatus = "current" | "upcoming" | "ended";

/**
 * Where a tenancy stands on `today` ("YYYY-MM-DD", London): ended once it
 * has an end date, upcoming before the move-in date, otherwise current.
 */
export function tenancyStatus(
  tenancy: { startDate: string; endDate: string | null },
  today: string,
): TenancyStatus {
  if (tenancy.endDate !== null) return "ended";
  return tenancy.startDate > today ? "upcoming" : "current";
}

/** The status words used in pills (docs/DESIGN_SYSTEM.md §5). */
export function tenancyStatusLabel(status: TenancyStatus): string {
  switch (status) {
    case "current":
      return "Current";
    case "upcoming":
      return "Moving in";
    case "ended":
      return "Moved out";
  }
}

/** "Room 2, Sample House 01", or just the home when it is let whole. */
export function placeName(
  home: { name: string },
  room: { name: string } | null,
): string {
  return room ? `${room.name}, ${home.name}` : home.name;
}

/** "1 tenancy", "3 tenancies". */
export function tenanciesCountLabel(count: number): string {
  return `${count} ${count === 1 ? "tenancy" : "tenancies"}`;
}

/**
 * Which of a tenant's fields were filled in, by name only (for audit_log,
 * which must never hold names or contact details).
 */
export function filledTenantFields(
  values: Record<string, string | null | undefined>,
): string[] {
  return Object.entries(values)
    .filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    )
    .map(([key]) => key)
    .sort();
}

type Param = string | string[] | undefined;

/** The tenants list address: `/tenants`, `/tenants?archived=1&page=2`. */
export function tenantsListHref({
  page = 1,
  archived = false,
}: {
  page?: number;
  archived?: boolean;
}): string {
  const params = new URLSearchParams();
  if (archived) params.set("archived", "1");
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/tenants?${query}` : "/tenants";
}

/** The first value of a search parameter, if any. */
export function firstParam(value: Param): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

import { describe, expect, it } from "vitest";

import {
  filledTenantFields,
  firstParam,
  placeName,
  tenanciesCountLabel,
  tenancyStatus,
  tenancyStatusLabel,
  tenantsListHref,
} from "./tenants";

describe("tenancyStatus", () => {
  const today = "2026-11-29";

  it("is current from the move-in day until they move out", () => {
    expect(
      tenancyStatus({ startDate: "2026-01-05", endDate: null }, today),
    ).toBe("current");
    expect(tenancyStatus({ startDate: today, endDate: null }, today)).toBe(
      "current",
    );
  });

  it("is upcoming before the move-in day", () => {
    expect(
      tenancyStatus({ startDate: "2026-12-01", endDate: null }, today),
    ).toBe("upcoming");
  });

  it("has ended once there is a move-out date, even a future one", () => {
    expect(
      tenancyStatus({ startDate: "2026-01-05", endDate: "2026-06-30" }, today),
    ).toBe("ended");
    expect(
      tenancyStatus({ startDate: "2026-01-05", endDate: "2027-01-01" }, today),
    ).toBe("ended");
  });

  it("uses the same words everywhere", () => {
    expect(tenancyStatusLabel("current")).toBe("Current");
    expect(tenancyStatusLabel("upcoming")).toBe("Moving in");
    expect(tenancyStatusLabel("ended")).toBe("Moved out");
  });
});

describe("placeName", () => {
  it("names the room and the home, or just the home", () => {
    expect(placeName({ name: "Sample House 01" }, { name: "Room 2" })).toBe(
      "Room 2, Sample House 01",
    );
    expect(placeName({ name: "Sample House 01" }, null)).toBe(
      "Sample House 01",
    );
  });
});

describe("tenanciesCountLabel", () => {
  it("counts tenancies in plain words", () => {
    expect(tenanciesCountLabel(0)).toBe("0 tenancies");
    expect(tenanciesCountLabel(1)).toBe("1 tenancy");
    expect(tenanciesCountLabel(3)).toBe("3 tenancies");
  });
});

describe("filledTenantFields", () => {
  it("lists the names of filled fields only, never their values", () => {
    const fields = filledTenantFields({
      fullName: "Taylor Example",
      phone: "07700 900123",
      email: null,
      notes: "",
      city: undefined,
    });
    expect(fields).toEqual(["fullName", "phone"]);
    expect(fields.join(" ")).not.toMatch(/Taylor|07700/);
  });
});

describe("tenantsListHref", () => {
  it("builds the list address", () => {
    expect(tenantsListHref({})).toBe("/tenants");
    expect(tenantsListHref({ page: 2 })).toBe("/tenants?page=2");
    expect(tenantsListHref({ archived: true, page: 3 })).toBe(
      "/tenants?archived=1&page=3",
    );
    expect(tenantsListHref({ archived: true, page: 1 })).toBe(
      "/tenants?archived=1",
    );
  });

  it("reads the first value of a search parameter", () => {
    expect(firstParam(["a", "b"])).toBe("a");
    expect(firstParam("a")).toBe("a");
    expect(firstParam(undefined)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";

import {
  EMPTY_TENANT_RECORD_FORM,
  MAX_TENANT_NOTES,
  tenantRecordSchema,
  type TenantRecordInput,
} from "./tenant-records";

const base: TenantRecordInput = {
  ...EMPTY_TENANT_RECORD_FORM,
  fullName: "  Taylor Example ",
  phone: " 07700 900123 ",
};

function errorsOf(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return Object.fromEntries(
    (result.error?.issues ?? []).map((issue) => [
      issue.path.join("."),
      issue.message,
    ]),
  );
}

describe("tenantRecordSchema", () => {
  it("cleans up a tenant with only a name and phone", () => {
    expect(tenantRecordSchema.parse(base)).toEqual({
      fullName: "Taylor Example",
      email: null,
      phone: "07700 900123",
      addressLine1: null,
      addressLine2: null,
      city: null,
      postcode: null,
      notes: null,
    });
  });

  it("asks for the name", () => {
    expect(
      errorsOf(tenantRecordSchema.safeParse({ ...base, fullName: "  " })),
    ).toEqual({ fullName: "Enter the tenant's name" });
  });

  it("checks the email and postcode, and tidies them", () => {
    expect(
      tenantRecordSchema.parse({
        ...base,
        email: " Taylor@Example.com ",
        postcode: "sw1a1aa",
      }),
    ).toMatchObject({ email: "taylor@example.com", postcode: "SW1A 1AA" });
    expect(
      errorsOf(
        tenantRecordSchema.safeParse({
          ...base,
          email: "taylor at home",
          postcode: "nowhere",
        }),
      ),
    ).toEqual({
      email: "Enter a valid email address, like name@example.com",
      postcode: "Enter a real UK postcode, like SW1A 1AA",
    });
  });

  it("limits how long the answers can be", () => {
    expect(
      errorsOf(
        tenantRecordSchema.safeParse({
          ...base,
          fullName: "a".repeat(201),
          phone: "1".repeat(41),
          notes: "n".repeat(MAX_TENANT_NOTES + 1),
        }),
      ),
    ).toEqual({
      fullName: "Please use 200 characters or fewer",
      phone: "Please use 40 characters or fewer",
      notes: "Please use 2000 characters or fewer",
    });
  });
});

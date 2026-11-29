import { expect, type Page, test } from "@playwright/test";

import {
  addDemoHome,
  createTestUser,
  hasAdminEnv,
  ownedOrganisationId,
} from "./helpers/auth";
import { openFromMenu } from "./helpers/nav";

/**
 * Tenants as records (roadmap C2): add a tenant from the Tenants page,
 * add them to a home by choosing them from the list, see the tenancy on
 * their record and their record from the tenancy, edit their details,
 * move them out and archive them with Undo. Checked at phone, tablet and
 * desktop widths, with screenshots for the daily log. Fictional data only.
 * Runs against the dev Supabase project in .env.local.
 */
const WIDTHS = [
  { name: "phone", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 1000 },
] as const;

const HOME = "Sample House 01";
const TENANT = "Taylor Example";

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("tenant records", () => {
  test.skip(
    !hasAdminEnv(),
    "Needs SUPABASE_SERVICE_ROLE_KEY in .env.local to create a test user.",
  );

  let user: Awaited<ReturnType<typeof createTestUser>>;
  let homeId: string;

  test.beforeEach(async () => {
    user = await createTestUser();
    homeId = await addDemoHome(await ownedOrganisationId(user.userId), HOME);
  });

  test.afterEach(async () => {
    await user?.cleanup();
  });

  for (const size of WIDTHS) {
    test(`at ${size.name} width`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await user.signIn(page);

      // Empty list, then add a person on their own.
      await openFromMenu(page, "Tenants");
      await expect(
        page.getByRole("heading", { name: "Add your first tenant" }),
      ).toBeVisible();
      await page.getByRole("link", { name: "Add a tenant" }).first().click();
      await page.getByRole("button", { name: "Save tenant" }).click();
      await expect(page.getByText("Enter the tenant's name")).toBeVisible();
      await page.getByLabel("Full name").fill(TENANT);
      await page.getByLabel("Phone (optional)").fill("07700 900123");
      await page.getByLabel("Postcode (optional)").fill("ls6 1aa");
      await page.getByRole("button", { name: "Save tenant" }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: TENANT }),
      ).toBeVisible();
      await expect(page.getByText("Not in a home yet.")).toBeVisible();
      await expect(page.getByText("LS6 1AA")).toBeVisible();
      await expectNoSidewaysScroll(page);

      // Add them to the home by choosing them from the list.
      await page.goto(`/homes/${homeId}`);
      await page
        .getByRole("link", { name: /Add a tenant/ })
        .first()
        .click();
      await page
        .getByRole("radio", { name: /Yes, choose them from the list/ })
        .check();
      await page.getByLabel("Tenant", { exact: true }).selectOption({
        label: TENANT,
      });
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByLabel("Rent each month, in pounds").fill("650");
      await page.getByLabel("Day of the month rent is due").selectOption("1");
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByRole("button", { name: "Save tenant" }).click();

      // The tenancy page, with their record in the Tenant card.
      await expect(page).toHaveURL(/\/tenancies\//);
      await expect(
        page.getByRole("heading", { level: 1, name: TENANT }),
      ).toBeVisible();
      await expect(
        page.getByText("£650 a month, due on the 1st"),
      ).toBeVisible();
      await page.screenshot({
        path: `test-results/screens/tenancy-${size.name}.png`,
        fullPage: true,
      });
      const tenancyUrl = page.url();
      await page
        .getByRole("region", { name: "Tenant" })
        .getByRole("link", { name: new RegExp(TENANT) })
        .click();

      // Their record lists the tenancy with DD/MM/YYYY dates.
      await expect(
        page.getByRole("heading", { level: 1, name: TENANT }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: HOME })).toBeVisible();
      await expect(page.getByText(/\d{2}\/\d{2}\/\d{4}/).first()).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Archive this tenant" }),
      ).toHaveCount(0);
      await expectNoSidewaysScroll(page);
      await page.screenshot({
        path: `test-results/screens/tenant-${size.name}.png`,
        fullPage: true,
      });

      // Edit their details: the tenancy shows the new phone number.
      await page.getByRole("link", { name: "Edit tenant" }).click();
      await page.getByLabel("Phone (optional)").fill("07700 900456");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("07700 900456")).toBeVisible();
      await page.goto(tenancyUrl);
      await expect(page.getByText("07700 900456")).toBeVisible();

      // The list shows where they live.
      await page.goto("/tenants");
      await expect(page.getByText(HOME).first()).toBeVisible();
      await expectNoSidewaysScroll(page);
      await page.screenshot({
        path: `test-results/screens/tenants-${size.name}.png`,
        fullPage: true,
      });

      // Moved out, they can be archived (with Undo).
      await page.goto(tenancyUrl);
      await page.getByRole("button", { name: "Tenant moved out" }).click();
      await expect(page.getByText(/This tenant moved out on/)).toBeVisible();
      await page
        .getByRole("region", { name: "Tenant" })
        .getByRole("link", { name: new RegExp(TENANT) })
        .click();
      await page.getByRole("button", { name: "Archive this tenant" }).click();
      await expect(page.getByText(`${TENANT} archived`)).toBeVisible();
      await page.getByRole("button", { name: "Undo" }).click();
      await expect(page.getByText(`${TENANT} is back`)).toBeVisible();
    });
  }
});

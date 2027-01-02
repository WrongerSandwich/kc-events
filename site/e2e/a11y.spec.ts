import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";

for (const scheme of ["light", "dark"] as const) {
  for (const path of ["/", "/week", "/week/2026-10-01", "/week/2026-10-01/sheet", "/explore", "/e/evt_e2e000000001", "/v/recordbar", "/k/music", "/r/johnson-county", "/v/kauffman-center-for-the-performing-arts", "/venues", "/changes", "/about", "/about/how-it-works", "/404"]) {
    test(`${path} passes axe in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(new Date("2026-10-05T17:00:00Z"));
      await page.goto(path);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  }
}

// The explorer's pressed filters, the open Custom dates fields, and the venue headings only show on a filtered link.
for (const scheme of ["light", "dark"] as const) {
  for (const path of ["/explore?when=7d&kind=music&region=johnson-county", "/explore?when=2026-10-09..2026-10-12&sort=venue"]) {
    test(`${path} passes axe in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(new Date("2026-10-05T17:00:00Z"));
      await page.goto(path);
      await expect(page.locator("html[data-slice]")).toHaveCount(0); // the explorer has its slice on screen
      await expect(page.locator(".rail [aria-pressed='true'], .rail details[open]").first()).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  }
}

// Forced colours (Windows High Contrast) paint every button alike and drop backgrounds; the pressed filters must still
// show (#194; audit 2026-10-21, A4). Chromium's emulation, not a real theme.
test.describe("forced colours", () => {
  test.use({ forcedColors: "active" });
  const fill = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);

  test("/ passes axe", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-05T17:00:00Z"));
    await page.goto("/");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });

  test("/explore passes axe, and a pressed filter in the rail is filled where an unpressed one is not", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-05T17:00:00Z"));
    await page.goto("/explore?when=7d&kind=music");
    await expect(page.locator("html[data-slice]")).toHaveCount(0);
    const rail = page.locator(".rail");
    const pressed = rail.getByRole("button", { name: /^Music\b/, pressed: true });
    await expect(pressed).toBeVisible();
    const unpressed = rail.getByRole("button", { pressed: false }).first();
    expect(await fill(pressed)).not.toBe(await fill(unpressed));
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});

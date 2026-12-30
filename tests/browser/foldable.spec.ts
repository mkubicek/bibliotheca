import { test, expect, publish, share } from "./fixtures";
import type { Locator } from "@playwright/test";

// The open inner display of iPhone Duo, as Safari sizes it.
const upright = { width: 669, height: 867 };
const sideways = { width: 951, height: 585 };

test.use({ hasTouch: true, isMobile: true });

const box = async (locator: Locator) => (await locator.boundingBox())!;

test("the open display lays out the library for touch", async ({ owner }) => {
  await owner.setViewportSize(upright);
  const item = await publish(owner);
  const title = item.getByRole("button", { name: "Field notes", exact: true });
  const preview = item.getByRole("button", { name: /Preview/ });
  const remove = item.getByRole("button", { name: /Delete/ });
  expect((await box(preview)).height).toBeGreaterThanOrEqual(44);
  expect((await box(preview)).y).toBeGreaterThan((await box(title)).y + 30);
  expect((await box(remove)).y).toBe((await box(preview)).y);

  await owner.setViewportSize(sideways);
  // Held sideways the actions sit beside the title, in one row.
  expect((await box(preview)).x).toBeGreaterThan(sideways.width / 2);
  expect((await box(remove)).y).toBe((await box(preview)).y);
  expect((await box(remove)).x + (await box(remove)).width).toBeLessThanOrEqual(
    sideways.width,
  );
});

test("comments rise from the bottom upright and sit beside sideways", async ({
  owner,
  guest,
}) => {
  await publish(owner);
  const url = await share(owner);
  await guest.setViewportSize(upright);
  await guest.goto(url);
  await guest.getByRole("button", { name: /Comments/ }).click();
  const panel = guest.locator("#commentsPanel");
  const preview = guest.locator(".preview-pane");
  await expect
    .poll(async () => (await box(panel)).height)
    .toBeGreaterThan(upright.height * 0.4);
  expect((await box(preview)).width).toBe(upright.width);
  expect((await box(panel)).y).toBeGreaterThanOrEqual(
    (await box(preview)).y + (await box(preview)).height - 1,
  );

  await guest.setViewportSize(sideways);
  await expect.poll(async () => (await box(panel)).width).toBeGreaterThan(300);
  await expect
    .poll(async () => (await box(panel)).x)
    .toBeGreaterThan(sideways.width / 2);
});

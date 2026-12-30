import { test, expect, publish, share } from "./fixtures";

// Map a normal HTTP site to the local test server without making it a
// trustworthy localhost origin or relying on external DNS.
test.use({
  hostSuffix: "library.test",
  launchOptions: {
    args: [
      "--host-resolver-rules=MAP *.library.test 127.0.0.1",
      "--no-proxy-server",
    ],
  },
});

for (const singleOrigin of [true, false]) {
  test.describe(singleOrigin ? "single host" : "separate content host", () => {
    test.use({ singleOrigin });
    test("HTTP previews work for owners and guests without Fetch Metadata", async ({
      owner,
      guest,
    }) => {
      expect(await owner.evaluate(() => window.isSecureContext)).toBe(false);
      const item = await publish(owner, {
        name: "report.html",
        mimeType: "text/html",
        buffer: Buffer.from(
          '<h1>Static</h1><script>document.querySelector("h1").textContent="Interactive"</script>',
        ),
      });
      const url = await share(owner);
      const expected = singleOrigin ? "Static" : "Interactive";
      const render = owner.waitForResponse((r) =>
        r.url().includes("/preview-content"),
      );
      await item.getByRole("button", { name: /Preview/ }).click();
      const response = await render;
      expect(await response.request().headerValue("sec-fetch-dest")).toBeNull();
      expect(response.status()).toBe(200);
      const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
      await expect(
        shell.frameLocator("#preview").getByRole("heading"),
      ).toHaveText(expected);
      const guestRender = guest.waitForResponse((r) =>
        r.url().includes("/preview-content"),
      );
      await guest.goto(url);
      const guestResponse = await guestRender;
      expect(guestResponse.request().method()).toBe("POST");
      expect(
        await guestResponse.request().headerValue("sec-fetch-dest"),
      ).toBeNull();
      const policy = await guestResponse.headerValue("content-security-policy");
      expect(policy).toContain(
        singleOrigin ? "sandbox;" : "sandbox allow-scripts;",
      );
      expect(policy).not.toContain("allow-same-origin");
      const frame = guest.frameLocator("#preview");
      await expect(frame.getByRole("heading")).toHaveText(expected);
      await guest.reload();
      await expect(frame.getByRole("heading")).toHaveText(expected);
      const { origin, pathname } = new URL(url);
      await guest.goto(origin + pathname + "/content");
      await expect(guest).toHaveURL(origin + pathname);
      await expect(frame.getByRole("heading")).toHaveText(expected);
    });
  });
}

import { readFile } from "node:fs/promises";
import { test, expect, publish, share } from "./fixtures";

for (const type of ["pdf", "png", "jpeg"]) {
  test(
    type + " guest download preserves the original bytes",
    async ({ owner, guest }) => {
      const mimeType = type === "pdf" ? "application/pdf" : "image/" + type;
      if (type === "pdf")
        await owner.addStyleTag({
          content:
            "body::after{content:'Second page';display:block;break-before:page}",
        });
      const buffer =
        type === "pdf"
          ? await owner.pdf()
          : await owner.screenshot({ type: type === "png" ? "png" : "jpeg" });
      if (type === "pdf") await owner.reload();
      await publish(owner, { name: "report." + type, mimeType, buffer });
      await guest.goto(await share(owner));
      if (type === "pdf") {
        const reader = guest.frameLocator("#preview");
        const page = reader.getByLabel("Page", { exact: true });
        await expect(reader.locator("output")).toHaveText(/^\/ [2-9]/);
        await expect(page).toHaveValue("1");
        await reader.getByRole("button", { name: "Next" }).click();
        await expect(page).toHaveValue("2");
        await reader.getByRole("button", { name: "Previous" }).click();
        await expect(page).toHaveValue("1");
      } else {
        const img = guest.frameLocator("#preview").locator("img");
        await expect
          .poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0);
      }
      const saved = guest.waitForEvent("download");
      await guest.getByRole("link", { name: "Download" }).click();
      const file = await saved;
      expect(file.suggestedFilename()).toMatch(new RegExp("\\." + type + "$"));
      expect((await readFile(await file.path())).equals(buffer)).toBe(true);
    },
  );
}

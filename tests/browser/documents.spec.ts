import { test, expect, publish, share } from "./fixtures";
import { epub, docx } from "../documents";
import { formats } from "../../src/server/documents/formats";
for (const [type, buffer] of [
  ["docx", docx],
  ["epub", epub],
] as const) {
  test(
    type + " supports anchored review and guest highlights",
    async ({ owner, guest }) => {
      const item = await publish(owner, {
        name: "book." + type,
        mimeType: formats[type],
        buffer,
      });
      const url = await share(owner);
      await item.getByRole("button", { name: /Preview/ }).click();
      const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
      const p = shell.frameLocator("#preview").locator("p").first();
      await p.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
      await shell.getByPlaceholder("Add an annotation").fill("Check reference");
      await shell.getByRole("button", { name: "Save annotation" }).click();
      await expect(p.locator("mark")).toBeVisible();
      await guest.goto(url);
      await expect(guest.frameLocator("#preview").locator("mark")).toHaveText(
        type === "docx" ? "Selectable annotation text" : "First & foremost",
      );
    },
  );
}

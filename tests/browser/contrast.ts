import type { Locator } from "@playwright/test";

/** The WCAG contrast of an element's text against the background behind it. */
export function contrast(locator: Locator) {
  return locator.evaluate((element) => {
    const channels = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const luminance = (colour: number[]) =>
      colour.slice(0, 3).reduce((sum, value, index) => {
        const c = value / 255;
        const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index];
      }, 0);
    let background = [255, 255, 255];
    for (let e: Element | null = element; e; e = e.parentElement) {
      const colour = channels(getComputedStyle(e).backgroundColor);
      if ((colour[3] ?? 1) > 0.5) {
        background = colour;
        break;
      }
    }
    const a = luminance(channels(getComputedStyle(element).color));
    const b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

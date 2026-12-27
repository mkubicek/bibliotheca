import "pdfjs-dist/build/pdf.worker.mjs";
import { getDocument, TextLayer } from "pdfjs-dist";

const prev = document.querySelector<HTMLButtonElement>("#prev")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const status = document.querySelector("output")!;
const message = document.querySelector("p")!;
const canvas = document.querySelector("canvas")!;
const sheet = document.querySelector<HTMLDivElement>("#sheet")!;
const layer = document.querySelector<HTMLDivElement>(".textLayer")!;
function failed() {
  message.hidden = false;
  message.textContent =
    "Unable to display this PDF. Download the original to open it locally.";
  sheet.hidden = true;
}
async function start() {
  const source = document.querySelector("#data")!;
  const data = Uint8Array.from(atob(source.textContent!), (c) =>
    c.charCodeAt(0),
  );
  source.remove();
  const task = getDocument({
    data,
    useWasm: false,
    useWorkerFetch: false,
    maxImageSize: 16000000,
  });
  const pdf = await task.promise;
  let current = 1;
  let busy = false;
  let width = 0;
  async function show(pageNumber: number) {
    busy = true;
    prev.disabled = next.disabled = true;
    width = document.documentElement.clientWidth;
    try {
      const page = await pdf.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      // Drawn at the size shown, so the selectable text lines up with it.
      const scale = Math.min(
        2,
        Math.max(1, width - 24) / base.width,
        4096 / Math.max(base.width, base.height),
      );
      const viewport = page.getViewport({ scale });
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = viewport.width * density;
      canvas.height = viewport.height * density;
      canvas.style.width = viewport.width + "px";
      canvas.style.height = viewport.height + "px";
      await page.render({
        canvas,
        viewport,
        transform: [density, 0, 0, density, 0, 0],
      }).promise;
      sheet.hidden = false;
      layer.replaceChildren();
      layer.style.setProperty("--total-scale-factor", String(scale));
      await new TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport,
      }).render();
      document.dispatchEvent(new Event("bibliotheca:rendered"));
      page.cleanup();
      if (current !== pageNumber) scrollTo(0, 0);
      current = pageNumber;
      message.hidden = true;
      status.textContent = current + " / " + pdf.numPages;
    } catch {
      failed();
    } finally {
      busy = false;
      prev.disabled = current <= 1;
      next.disabled = current >= pdf.numPages;
    }
  }
  prev.onclick = () => show(current - 1);
  next.onclick = () => show(current + 1);
  let redraw = 0;
  function fit() {
    clearTimeout(redraw);
    redraw = window.setTimeout(() => {
      if (busy) fit();
      else if (document.documentElement.clientWidth !== width) show(current);
    }, 150);
  }
  addEventListener("resize", fit);
  await show(1);
  // The frame may have been resized while the first page was drawing.
  fit();
}
start().catch(failed);

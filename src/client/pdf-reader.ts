import "pdfjs-dist/build/pdf.worker.mjs";
import { getDocument } from "pdfjs-dist";

const prev = document.querySelector<HTMLButtonElement>("#prev")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const status = document.querySelector("output")!;
const message = document.querySelector("p")!;
const canvas = document.querySelector("canvas")!;
function failed() {
  message.hidden = false;
  message.textContent =
    "Unable to display this PDF. Download the original to open it locally.";
  canvas.hidden = true;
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
  async function show(pageNumber: number) {
    prev.disabled = next.disabled = true;
    try {
      const page = await pdf.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 4096 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      current = pageNumber;
      canvas.hidden = false;
      message.hidden = true;
      status.textContent = current + " / " + pdf.numPages;
      scrollTo(0, 0);
    } catch {
      failed();
    } finally {
      prev.disabled = current <= 1;
      next.disabled = current >= pdf.numPages;
    }
  }
  prev.onclick = () => show(current - 1);
  next.onclick = () => show(current + 1);
  await show(1);
}
start().catch(failed);

import "pdfjs-dist/build/pdf.worker.mjs";
import { getDocument, TextLayer, type PDFDocumentProxy } from "pdfjs-dist";

const element = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const bar = element("#bar");
const toggle = element<HTMLButtonElement>("#toggle");
const prev = element<HTMLButtonElement>("#prev");
const next = element<HTMLButtonElement>("#next");
const number = element<HTMLInputElement>("#number");
const total = document.querySelector("output")!;
const zoomOut = element<HTMLButtonElement>("#out");
const fitWidth = element<HTMLButtonElement>("#fit");
const zoomIn = element<HTMLButtonElement>("#in");
const contents = element("#contents");
const message = document.querySelector("p")!;
const main = document.querySelector("main")!;

function failed() {
  message.hidden = false;
  message.className = "";
  message.textContent =
    "Unable to display this PDF. Download the original to open it locally.";
  main.hidden = true;
}
interface Quote {
  quote: string;
  prefix: string;
  suffix: string;
}
// The annotation script asks for the page of a comment that is not on screen. It
// can ask before the document has loaded, so the request waits here.
let wanted: Quote | null = null;
let turn = () => {};
document.addEventListener("bibliotheca:find", (event) => {
  wanted = (event as CustomEvent<Quote>).detail;
  turn();
});
/** A page, and how far down it the top of the view is, as a share of it. */
interface ReaderPlace {
  at: number;
  part: number;
}
// Where the reader left off, or null. Like a comment, it can arrive early.
let left: ReaderPlace | null | undefined;
let resume = () => {};
document.addEventListener("bibliotheca:restore", (event) => {
  left = (event as CustomEvent<ReaderPlace | null>).detail;
  resume();
});
const squeeze = (value: string) => value.replace(/\s+/g, "");

const zooms = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];

interface Size {
  width: number;
  height: number;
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
  const count = pdf.numPages;
  let zoom = 1;
  let width = 0;

  // Every page has its place from the start, sized like the first until its own
  // size is known. Only the pages near the reader are drawn.
  const sizeOf = async (page: number): Promise<Size> => {
    const view = (await pdf.getPage(page)).getViewport({ scale: 1 });
    return { width: view.width, height: view.height };
  };
  const first = await sizeOf(1);
  const sizes: Size[] = Array.from({ length: count }, () => first);
  const sheets = sizes.map((_, index) => {
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.dataset.page = String(index + 1);
    return sheet;
  });
  main.append(...sheets);

  function scaleOf(index: number) {
    const size = sizes[index];
    const fit = Math.min(2, Math.max(1, width - 24) / size.width);
    return Math.min(fit * zoom, 4096 / Math.max(size.width, size.height));
  }
  function measure(index: number) {
    const scale = scaleOf(index);
    sheets[index].style.width = sizes[index].width * scale + "px";
    sheets[index].style.height = sizes[index].height * scale + "px";
  }

  /** How far down which page the top of the view is, as a share of the page. */
  interface Spot {
    page: number;
    part: number;
    /** Set by a jump: this page is current, also if others show more. */
    jump?: true;
    entry?: HTMLElement;
  }
  // Where the view was put last. Near the end, or before all pages have their
  // size, it may not get there at once, so this counts until the reader moves on.
  let put: (Spot & { at: number }) | null = null;
  function held() {
    // A window that grew taller moves the end of the document up by itself.
    const { scrollHeight, clientHeight } = document.documentElement;
    const at = Math.min(put?.at ?? 0, scrollHeight - clientHeight);
    return Math.abs(scrollY - at) < 2 ? put : null;
  }
  function show(spot: Spot) {
    const box = sheets[spot.page - 1].getBoundingClientRect();
    const down = box.top + spot.part * box.height - bar.offsetHeight;
    // Not `scrollBy`: while an iPhone turns, it moves by that much twice.
    scrollTo(scrollX, Math.round(scrollY + down));
    put = { ...spot, at: scrollY };
  }
  /** The first page with something of it below the bar. */
  function uppermost() {
    const top = bar.offsetHeight;
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (sheets[middle].getBoundingClientRect().bottom > top) high = middle;
      else low = middle + 1;
    }
    return low + 1;
  }
  function topmost(): Spot {
    const page = uppermost();
    const box = sheets[page - 1].getBoundingClientRect();
    return { page, part: (bar.offsetHeight - box.top) / box.height };
  }
  /** The page showing the most of itself; the first of several equals. */
  function current() {
    const spot = held();
    if (spot?.jump) return spot.page;
    const top = bar.offsetHeight;
    const first = uppermost() - 1;
    let page = first;
    let most = 0;
    for (let index = first; index < count; index++) {
      const box = sheets[index].getBoundingClientRect();
      if (box.top >= innerHeight) break;
      const shown = Math.min(box.bottom, innerHeight) - Math.max(box.top, top);
      if (shown > most + 1) [page, most] = [index, shown];
    }
    return page + 1;
  }
  let mark: Mark = () => {};
  function report() {
    const page = current();
    // How far down that page the reader is, for headings within it.
    const box = sheets[page - 1].getBoundingClientRect();
    const line = bar.offsetHeight + innerHeight / 3;
    mark(page, Math.max(0, line - box.top) / box.height, held()?.entry);
    if (document.activeElement !== number) number.value = String(page);
    prev.disabled = page <= 1;
    next.disabled = page >= count;
  }

  /** Changes page sizes without moving what the reader is looking at. */
  function keeping(change: () => void) {
    const spot = held() ?? topmost();
    change();
    show(spot);
  }

  /** Indices of the pages within `screens` screen heights of the view. */
  function near(screens: number) {
    const reach = innerHeight * screens;
    const found: number[] = [];
    const from = current() - 1;
    const inside = (index: number) => {
      const box = sheets[index].getBoundingClientRect();
      return box.bottom > -reach && box.top < innerHeight + reach;
    };
    for (let index = from; index >= 0 && inside(index); index--)
      found.push(index);
    for (let index = from + 1; index < count && inside(index); index++)
      found.push(index);
    return found;
  }

  async function draw(index: number) {
    const sheet = sheets[index];
    const page = await pdf.getPage(index + 1);
    const scale = scaleOf(index);
    const viewport = page.getViewport({ scale });
    // A large canvas fails silently on phones, so detail gives way first.
    const density = Math.min(
      2,
      window.devicePixelRatio || 1,
      Math.sqrt(16e6 / (viewport.width * viewport.height)),
    );
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width * density;
    canvas.height = viewport.height * density;
    await page.render({
      canvas,
      viewport,
      transform: [density, 0, 0, density, 0, 0],
    }).promise;
    const layer = document.createElement("div");
    layer.className = "textLayer";
    layer.style.setProperty("--total-scale-factor", String(scale));
    sheet.replaceChildren(canvas, layer);
    await new TextLayer({
      textContentSource: page.streamTextContent(),
      container: layer,
      viewport,
    }).render();
    sheet.dataset.scale = String(scale);
    page.cleanup();
    document.dispatchEvent(new Event("bibliotheca:rendered"));
  }

  let drawing = false;
  async function paint() {
    if (drawing) return;
    drawing = true;
    try {
      // The view may move while a page is drawn, so the choice is made anew.
      for (;;) {
        const index = near(1).find(
          (i) => sheets[i].dataset.scale !== String(scaleOf(i)),
        );
        if (index === undefined) break;
        await draw(index);
        message.hidden = true;
      }
      // Pages far away give their memory back, unless text on them is selected.
      const keep = new Set(near(3));
      const selection = getSelection();
      let released = false;
      sheets.forEach((sheet, index) => {
        if (keep.has(index) || !sheet.firstChild) return;
        if (!selection?.isCollapsed && selection?.containsNode(sheet, true))
          return;
        sheet.replaceChildren();
        delete sheet.dataset.scale;
        released = true;
      });
      if (released) document.dispatchEvent(new Event("bibliotheca:rendered"));
    } catch {
      failed();
    } finally {
      drawing = false;
    }
  }

  function goTo(page: number, offset = 0, entry?: HTMLElement) {
    const target = Math.min(count, Math.max(1, Math.round(page) || 1));
    const box = sheets[target - 1].getBoundingClientRect();
    show({ page: target, part: (offset - 8) / box.height, jump: true, entry });
    number.blur();
    report();
    void paint();
  }

  // Measured on the window, not on `main`: wide pages would hold that open.
  const available = () =>
    document.documentElement.clientWidth -
    (contents.hidden || innerWidth < 700 ? 0 : contents.offsetWidth);
  function layout() {
    width = available();
    sizes.forEach((_, index) => measure(index));
  }
  layout();

  prev.onclick = () => goTo(current() - 1);
  next.onclick = () => goTo(current() + 1);
  number.onchange = () => goTo(Number(number.value));
  number.onfocus = () => number.select();
  total.textContent = "/ " + count;
  number.disabled = zoomOut.disabled = fitWidth.disabled = false;
  zoomIn.disabled = false;
  function zoomTo(value: number) {
    zoom = value;
    keeping(layout);
    zoomOut.disabled = zoom === zooms[0];
    zoomIn.disabled = zoom === zooms[zooms.length - 1];
    void paint();
  }
  zoomOut.onclick = () => zoomTo(zooms[zooms.indexOf(zoom) - 1]);
  zoomIn.onclick = () => zoomTo(zooms[zooms.indexOf(zoom) + 1]);
  fitWidth.onclick = () => zoomTo(1);

  /** Says where the reader is, once the frame around has asked for it. */
  let telling = false;
  function tell() {
    if (!telling) return;
    const { page: at, part: down } = topmost();
    const part = Math.min(1, Math.max(0, down));
    document.dispatchEvent(
      new CustomEvent("bibliotheca:place", { detail: { at, part } }),
    );
  }
  let frame = 0;
  addEventListener("scroll", () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (!held()) put = null;
      report();
      void paint();
      tell();
    });
  });
  let resized = 0;
  function refit() {
    keeping(layout);
    clearTimeout(resized);
    resized = window.setTimeout(() => {
      report();
      void paint();
    }, 150);
  }
  addEventListener("resize", refit);

  async function find(target: Quote) {
    const { quote, prefix, suffix } = {
      quote: squeeze(target.quote),
      prefix: squeeze(target.prefix),
      suffix: squeeze(target.suffix),
    };
    let fallback = 0;
    for (let page = 1; page <= count; page++) {
      const { items } = await (await pdf.getPage(page)).getTextContent();
      const text = squeeze(
        items.map((item) => ("str" in item ? item.str : "")).join(""),
      );
      // By the same rule as the highlight.
      for (
        let at = text.indexOf(quote);
        at >= 0;
        at = text.indexOf(quote, at + 1)
      ) {
        const before = text.slice(0, at);
        const after = text.slice(at + quote.length);
        if (
          (before.endsWith(prefix) || prefix.endsWith(before)) &&
          (after.startsWith(suffix) || suffix.startsWith(after))
        )
          return goTo(page);
        fallback ||= page;
      }
    }
    if (fallback) goTo(fallback);
    else document.dispatchEvent(new CustomEvent("bibliotheca:missing"));
  }
  turn = () => {
    if (!wanted) return;
    const target = wanted;
    wanted = null;
    void find(target);
  };

  mark = await showContents(pdf, goTo, refit, report);
  // The sidebar may have taken some of the width.
  keeping(layout);
  resume = () => {
    if (left === undefined || telling) return;
    // The space above the first page is no place to come back from.
    if (left && (left.at > 1 || left.part > 0)) {
      // It stands above the pages, which would move up when it goes.
      message.hidden = true;
      show({ page: Math.min(count, left.at), part: left.part });
    }
    telling = true;
    report();
    void paint();
    tell();
  };
  resume();
  report();
  await paint();
  message.hidden = true;
  turn();

  // Learn the other pages' sizes while the reader starts on the first.
  for (let page = 2; page <= count; page++) {
    const size = await sizeOf(page);
    if (size.width === first.width && size.height === first.height) continue;
    keeping(() => {
      sizes[page - 1] = size;
      measure(page - 1);
    });
    void paint();
  }
}

type Outline = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>;

/** A bookmark's page, and how far down it, as a share of its height. */
interface Place {
  page: number;
  part: number;
}
/** Marks the entry for where the reader is, or the one just chosen. */
type Mark = (page: number, part: number, chosen?: HTMLElement) => void;

/** The document's own bookmarks, as a list that jumps to their places. */
async function showContents(
  pdf: PDFDocumentProxy,
  goTo: (page: number, offset?: number, entry?: HTMLElement) => void,
  refit: () => void,
  located: () => void,
): Promise<Mark> {
  const outline = await pdf.getOutline().catch(() => null);
  if (!outline?.length) return () => {};

  async function locate(
    dest: Outline[number]["dest"],
  ): Promise<Place | undefined> {
    const target =
      typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    if (!target) return;
    const [ref, kind] = target;
    const index =
      typeof ref === "object" && ref
        ? await pdf.getPageIndex(ref)
        : Number(ref);
    const page = await pdf.getPage(index + 1);
    // A bookmark may name a height on its page, measured from the bottom.
    const height =
      kind?.name === "XYZ"
        ? target[3]
        : kind?.name === "FitH" || kind?.name === "FitBH"
          ? target[2]
          : null;
    let part = 0;
    if (typeof height === "number") {
      const view = page.getViewport({ scale: 1 });
      const [, y] = view.convertToViewportPoint(0, height);
      part = Math.max(0, y / view.height);
    }
    return { page: index + 1, part };
  }
  const entries: {
    button: HTMLElement;
    dest: Outline[number]["dest"];
    place?: Place;
  }[] = [];
  async function follow(entry: (typeof entries)[number]) {
    const place = await locate(entry.dest);
    if (!place) return;
    if (innerWidth < 700) open(false);
    const sheet = document.querySelector(`[data-page="${place.page}"]`)!;
    goTo(place.page, place.part * sheet.clientHeight, entry.button);
  }

  let marked: HTMLElement | undefined;
  // The list moves with the reader, so the mark stays in sight.
  function reveal() {
    if (!marked || contents.hidden) return;
    const item = marked.getBoundingClientRect();
    const box = contents.getBoundingClientRect();
    if (item.top < box.top || item.bottom > box.bottom)
      contents.scrollTop += item.top - box.top - box.height / 3;
  }
  const mark: Mark = (page, part, chosen) => {
    let found = chosen;
    if (!found) {
      // The last bookmark at or before this spot, in the order of the pages.
      let best: Place | undefined;
      for (const { button, place } of entries) {
        if (!place || place.page > page) continue;
        if (place.page === page && place.part > part) continue;
        if (best && (place.page - best.page || place.part - best.part) < 0)
          continue;
        [found, best] = [button, place];
      }
      // Before the first bookmark, as on a cover, that one is what comes next.
      found ??= entries[0]?.button;
    }
    if (found === marked) return;
    marked?.removeAttribute("aria-current");
    found?.setAttribute("aria-current", "location");
    marked = found;
    reveal();
  };

  let listed = 0;
  function list(items: Outline, depth: number): HTMLUListElement {
    const ul = document.createElement("ul");
    for (const item of items) {
      if (++listed > 2000) break;
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.title;
      button.disabled = !item.dest;
      const entry = { button, dest: item.dest };
      if (item.dest) entries.push(entry);
      button.onclick = () => void follow(entry).catch(() => {});
      li.append(button);
      if (item.items.length && depth < 8)
        li.append(list(item.items, depth + 1));
      ul.append(li);
    }
    return ul;
  }
  contents.append(list(outline, 1));

  function open(shown: boolean) {
    contents.hidden = !shown;
    toggle.setAttribute("aria-expanded", String(shown));
    document.body.classList.toggle("with-contents", shown);
    reveal();
    refit();
  }
  // Over the page, not beside it, once the window narrows.
  matchMedia("(max-width:699px)").addEventListener("change", (event) => {
    if (event.matches) open(false);
  });
  toggle.hidden = false;
  toggle.onclick = () => open(Boolean(contents.hidden));
  open(innerWidth >= 900);
  // Finding every bookmark's page takes a while in a long list.
  void Promise.all(
    entries.map(async (entry) => {
      entry.place = await locate(entry.dest).catch(() => undefined);
    }),
  ).then(located);
  return mark;
}

start().catch(failed);

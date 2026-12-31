/**
 * The script every annotatable preview runs. It draws the highlights the frame
 * around it sends, says which one was clicked, and offers to comment on a
 * selection where that frame allows it. Selecting alone changes nothing, so
 * text can still be copied.
 *
 * A viewer can narrow the annotatable text with `data-annotation-root`, mark it
 * `data-annotation-paged` when only one page of it is present at a time, and
 * dispatch `bibliotheca:rendered` after changing it. A paged viewer also answers
 * `bibliotheca:find` by showing the page that holds the annotation in its detail.
 *
 * A viewer of long documents can also remember the reader's place. It answers
 * `bibliotheca:restore`, whose detail is a place it named earlier or null, and
 * from then on dispatches `bibliotheca:place` with the current one as its detail.
 * The bridge adds whether it was the reader who moved there.
 */
export const annotationBridge = `<script>(() => {
  "use strict";
  const style = document.createElement("style");
  style.textContent = "mark[data-artifact-annotation]{background:rgba(250,204,21,.4);color:inherit;border-radius:2px;padding:0;box-shadow:0 1px 0 #d97706;cursor:pointer}";
  document.head.append(style);
  let annotations = [];
  // The comment a link points at: scroll to it once.
  let focus = null, focused = null, sought = null;
  // Set for the owner: links into this library are passed on to be opened there.
  const { library } = document.currentScript.dataset;
  let allowed = false, offered = null, offer = null, waiting = 0;
  const root = () => document.querySelector("[data-annotation-root]") || document.body;

  function selected() {
    const selection = getSelection();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!root().contains(range.commonAncestorContainer)) return;
    const raw = selection.toString(), quote = raw.trim();
    if (!quote || quote.length > 2000) return;
    const offset = raw.indexOf(quote);
    const before = document.createRange();
    before.selectNodeContents(root());
    before.setEnd(range.startContainer, range.startOffset);
    const after = document.createRange();
    after.selectNodeContents(root());
    after.setStart(range.endContainer, range.endOffset);
    return {
      range,
      message: {
        type: "bibliotheca:selection",
        quote,
        prefix: (before.toString() + raw.slice(0, offset)).slice(-120),
        suffix: (raw.slice(offset + quote.length) + after.toString()).slice(0, 120),
      },
    };
  }

  // The button sits in a shadow tree outside the body, so the document's styles
  // and the annotatable text never see it.
  // Set as important, so that a document's own rules cannot move or hide it.
  const put = (name, value) => offer.style.setProperty(name, value, "important");

  function createOffer() {
    const host = document.createElement("bibliotheca-comment");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<style>button{font:600 13px/1 system-ui,sans-serif;background:#17191d;color:#fff;border:1px solid #fff6;border-radius:6px;padding:8px 12px;cursor:pointer;box-shadow:0 4px 14px #0005;white-space:nowrap}@media(pointer:coarse){button{min-height:44px;padding:0 18px;font-size:15px}}</style><button type=button>Comment</button>";
    // Pressing the button must not drop the selection it belongs to.
    shadow.addEventListener("pointerdown", (event) => event.preventDefault());
    shadow.addEventListener("mousedown", (event) => event.preventDefault());
    shadow.querySelector("button").addEventListener("click", () => {
      if (offered) parent.postMessage(offered.message, "*");
      withdraw();
      // The panel shows the quote from here on.
      getSelection().removeAllRanges();
    });
    document.documentElement.append(host);
    return host;
  }

  function place() {
    if (!offered) return;
    const rects = offered.range.getClientRects();
    const last = rects[rects.length - 1];
    if (!last) return withdraw();
    offer ||= createOffer();
    put("position", "fixed");
    put("z-index", "2147483647");
    put("display", "block");
    const { width, height } = offer.getBoundingClientRect();
    const below = last.bottom + 8;
    const top = below + height > innerHeight ? rects[0].top - height - 8 : below;
    // Kept on screen while any of the selection is; it leaves with it after that.
    const visible = last.bottom > 0 && rects[0].top < innerHeight;
    put("top", (visible ? Math.max(4, Math.min(top, innerHeight - height - 4)) : top) + "px");
    put("left", Math.max(4, Math.min(last.right - width, document.documentElement.clientWidth - width - 4)) + "px");
  }

  function withdraw() {
    offered = null;
    if (offer) put("display", "none");
  }

  function consider() {
    offered = allowed ? selected() || null : null;
    offered ? place() : withdraw();
  }

  function clear() {
    for (const mark of document.querySelectorAll("mark[data-artifact-annotation]")) mark.replaceWith(...mark.childNodes);
    root().normalize();
  }

  function textNodes(part) {
    const result = [];
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => !node.parentElement || node.parentElement.closest("script,style,noscript")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
    });
    let node;
    while ((node = walker.nextNode())) result.push(node);
    return result;
  }

  // Line breaks and spacing differ between a selection, the page and a new
  // revision, so text is compared without any whitespace.
  const squeeze = (value) => value.replace(/\\s+/g, "");

  function locate(text, annotation, strict) {
    let squeezed = "";
    const origin = [];
    for (let index = 0; index < text.length; index += 1) {
      if (/\\s/.test(text[index])) continue;
      squeezed += text[index];
      origin.push(index);
    }
    const quote = squeeze(annotation.quote);
    const prefix = squeeze(annotation.prefix), suffix = squeeze(annotation.suffix);
    if (!quote) return null;
    let found = -1;
    for (let at = squeezed.indexOf(quote); at >= 0; at = squeezed.indexOf(quote, at + 1)) {
      if (found < 0 && !strict) found = at;
      const before = squeezed.slice(0, at), after = squeezed.slice(at + quote.length);
      // Either side may be cut short, by a page edge or by the stored context.
      if ((before.endsWith(prefix) || prefix.endsWith(before)) && (after.startsWith(suffix) || suffix.startsWith(after))) {
        found = at;
        break;
      }
    }
    return found < 0 ? null : [origin[found], origin[found + quote.length - 1] + 1];
  }

  function highlight(annotation, part = root()) {
    let text = "";
    const positions = [];
    for (const node of textNodes(part)) {
      const start = text.length;
      text += node.data;
      positions.push({ node, start, end: text.length });
    }
    const range = locate(text, annotation, root().hasAttribute("data-annotation-paged"));
    if (!range) return false;
    const [start, end] = range;
    for (let index = positions.length - 1; index >= 0; index -= 1) {
      const item = positions[index];
      if (item.end <= start || item.start >= end) continue;
      let node = item.node;
      const from = Math.max(start, item.start) - item.start;
      const to = Math.min(end, item.end) - item.start;
      if (to < node.data.length) node.splitText(to);
      if (from > 0) node = node.splitText(from);
      const mark = document.createElement("mark");
      mark.dataset.artifactAnnotation = annotation.id;
      node.replaceWith(mark);
      mark.append(node);
    }
    return true;
  }

  function apply() {
    clear();
    // The pages drawn need not follow each other, and then what surrounds a
    // passage matches on its own page only.
    const pages = root().hasAttribute("data-annotation-paged") ? [...root().children] : [];
    for (const annotation of annotations) highlight(annotation) || pages.some((page) => highlight(annotation, page));
    // The highlights have cut the text up anew.
    if (kept) remember();
    if (!focus) return;
    const marks = document.querySelectorAll('mark[data-artifact-annotation="' + CSS.escape(focus) + '"]');
    if (marks.length) {
      for (let part = marks[0]; (part = part.parentElement.closest("details")); ) part.open = true;
      marks[0].scrollIntoView({ block: "center" });
      // A short ring shows which of the highlights was asked for. It fades, as
      // Chrome leaves traces of one that shrinks.
      for (const mark of marks) mark.animate?.([{ boxShadow: "0 0 0 5px #d97706" }, { boxShadow: "0 0 0 5px transparent" }], 900);
      focus = null;
    } else if (sought !== focus && root().hasAttribute("data-annotation-paged")) {
      // It may be on another page, which only the viewer can find.
      const annotation = annotations.find((item) => item.id === focus);
      if (!annotation) return;
      sought = focus;
      document.dispatchEvent(new CustomEvent("bibliotheca:find", { detail: annotation }));
    } else if (!root().hasAttribute("data-annotation-paged")) missing();
  }
  function missing() {
    parent.postMessage({ type: "bibliotheca:missing", id: focus }, "*");
    focus = null;
  }
  document.addEventListener("bibliotheca:missing", missing);

  // Restoring a place, a jump and a turned phone scroll too, but nobody reads on.
  let moved = false, width = innerWidth;
  for (const type of ["wheel", "touchmove", "pointerdown", "keydown"])
    addEventListener(type, () => (moved = true), { capture: true, passive: true });

  // At another width the text breaks elsewhere, so the line at the top is put
  // back there. It is remembered until the view moves in some other way, so that
  // turning a phone to and fro ends where it began. A paged viewer does its own.
  let kept = null, keptAt = 0;
  function remember() {
    kept = null;
    keptAt = scrollY;
    if (scrollY <= 0 || root().hasAttribute("data-annotation-paged")) return;
    const { left, right } = root().getBoundingClientRect();
    const x = (Math.max(left, 0) + Math.min(right, innerWidth)) / 2;
    let edge = 0;
    for (let y = 1; !kept && y < innerHeight / 2; y += 8) {
      const element = document.elementFromPoint(x, y);
      // A bar that stands still at the top is where the text begins.
      let still = element;
      while (still && !/fixed|sticky/.test(getComputedStyle(still).position)) still = still.parentElement;
      if (still) edge = still.getBoundingClientRect().bottom;
      else if (element) kept = lineAt(element, x, y, edge);
    }
  }
  /** The first letter of the line there, or how far down a picture it is. */
  function lineAt(element, x, y, edge) {
    const letter = (x, y) => {
      const range = document.caretRangeFromPoint?.(x, y);
      const text = range?.startContainer;
      if (text?.nodeType !== Node.TEXT_NODE || !text.length) return;
      range.setStart(text, Math.min(range.startOffset, text.length - 1));
      range.setEnd(text, range.startOffset + 1);
      const { top, bottom } = range.getBoundingClientRect();
      return { target: range, part: 0, gap: top, bottom };
    };
    const box = element.getBoundingClientRect();
    const found = letter(x, y);
    if (!found) return element === root() || element.contains(root()) ? null : { target: element, part: (edge - box.top) / box.height, gap: edge };
    // The first that can be read in full, not one cut off by the edge.
    if (found.gap < edge - 2) return null;
    const first = letter(box.left + 1, (found.gap + found.bottom) / 2);
    return first && Math.abs(first.gap - found.gap) < 2 ? first : found;
  }
  function hold() {
    const box = kept?.target.getBoundingClientRect();
    // Not scrollBy: while an iPhone turns, it moves by that much twice.
    if (box?.height) scrollTo({ top: scrollY + box.top + kept.part * box.height - kept.gap, behavior: "instant" });
    keptAt = scrollY;
  }
  addEventListener("scroll", () => {
    if (innerWidth === width && Math.abs(scrollY - keptAt) >= 2) remember();
  });
  addEventListener("resize", () => {
    if (innerWidth !== width) moved = false;
    width = innerWidth;
    hold();
  });
  document.addEventListener("bibliotheca:place", (event) => {
    parent.postMessage({ type: "bibliotheca:place", place: event.detail, screen: scrollY / innerHeight, moved }, "*");
  });
  addEventListener("message", (event) => {
    if (event.source === parent && event.data?.type === "bibliotheca:restore")
      document.dispatchEvent(new CustomEvent("bibliotheca:restore", { detail: event.data.place }));
    if (event.source !== parent || event.data?.type !== "bibliotheca:annotations" || !Array.isArray(event.data.annotations)) return;
    annotations = event.data.annotations.slice(0, 200).filter((annotation) => annotation
      && ["id", "quote", "prefix", "suffix"].every((key) => typeof annotation[key] === "string"));
    allowed = event.data.canAnnotate === true;
    if (typeof event.data.focus === "string" && event.data.focus !== focused) focus = focused = event.data.focus;
    // Asked for by a click, so it is shown however often it was shown before.
    if (typeof event.data.reveal === "string") {
      focus = event.data.reveal;
      moved = false;
      sought = null;
    }
    apply();
    consider();
  });
  document.addEventListener("bibliotheca:rendered", apply);
  // Touch selections are made without a mouse, so the selection itself is watched.
  document.addEventListener("selectionchange", () => {
    clearTimeout(waiting);
    waiting = setTimeout(consider, 250);
  });
  document.addEventListener("mouseup", (event) => {
    if (!offer || !event.composedPath().includes(offer)) setTimeout(consider, 0);
  });
  document.addEventListener("scroll", place, true);
  addEventListener("resize", place);
  document.addEventListener("click", (event) => {
    const mark = event.target.closest?.("mark[data-artifact-annotation]");
    if (mark && getSelection().isCollapsed) parent.postMessage({ type: "bibliotheca:open", id: mark.dataset.artifactAnnotation }, "*");
  });
  addEventListener("click", (event) => {
    const href = event.target.closest?.("a[href]")?.getAttribute("href");
    if (event.defaultPrevented || !library || !href?.startsWith(library + "/?")) return;
    event.preventDefault();
    parent.postMessage({ type: "bibliotheca:link", href }, "*");
  });
  // Saved on a device the page has no address of its own, so a link to a place
  // in it would leave it for the page around it. Spelled out, it stays.
  if (location.protocol === "about:") addEventListener("click", (event) => {
    const href = event.target.closest?.("a[href]")?.getAttribute("href");
    if (event.defaultPrevented || !href?.startsWith("#")) return;
    event.preventDefault();
    location.href = "about:srcdoc" + href;
  });
})()</script>`;

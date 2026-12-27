/**
 * The script every annotatable preview runs. It reports the reader's selection
 * to the frame around it and draws the highlights that frame sends back.
 *
 * A viewer can narrow the annotatable text with `data-annotation-root`, mark it
 * `data-annotation-paged` when only one page of it is present at a time, and
 * dispatch `bibliotheca:rendered` after changing it. A paged viewer also answers
 * `bibliotheca:find` by showing the page that holds the annotation in its detail.
 */
export const annotationBridge = `<script>(() => {
  "use strict";
  const style = document.createElement("style");
  style.textContent = "mark[data-artifact-annotation]{background:#d4d4d4;color:inherit;border-radius:2px;padding:0 1px;box-shadow:0 0 0 1px rgba(0,0,0,.14)}";
  document.head.append(style);
  let annotations = [];
  // The comment a link points at: scroll to it once.
  let focus = null, focused = null, sought = null;
  const root = () => document.querySelector("[data-annotation-root]") || document.body;

  function capture() {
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
    parent.postMessage({
      type: "bibliotheca:selection",
      quote,
      prefix: (before.toString() + raw.slice(0, offset)).slice(-120),
      suffix: (raw.slice(offset + quote.length) + after.toString()).slice(0, 120),
    }, "*");
  }

  function clear() {
    for (const mark of document.querySelectorAll("mark[data-artifact-annotation]")) mark.replaceWith(...mark.childNodes);
    root().normalize();
  }

  function textNodes() {
    const result = [];
    const walker = document.createTreeWalker(root(), NodeFilter.SHOW_TEXT, {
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

  function highlight(annotation) {
    let text = "";
    const positions = [];
    for (const node of textNodes()) {
      const start = text.length;
      text += node.data;
      positions.push({ node, start, end: text.length });
    }
    const range = locate(text, annotation, root().hasAttribute("data-annotation-paged"));
    if (!range) return;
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
  }

  function apply() {
    clear();
    for (const annotation of annotations) highlight(annotation);
    if (!focus) return;
    const mark = document.querySelector('mark[data-artifact-annotation="' + CSS.escape(focus) + '"]');
    if (mark) {
      mark.scrollIntoView({ block: "center" });
      focus = null;
    } else if (sought !== focus && root().hasAttribute("data-annotation-paged")) {
      // It may be on another page, which only the viewer can find.
      const annotation = annotations.find((item) => item.id === focus);
      if (!annotation) return;
      sought = focus;
      document.dispatchEvent(new CustomEvent("bibliotheca:find", { detail: annotation }));
    }
  }

  addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.type !== "bibliotheca:annotations" || !Array.isArray(event.data.annotations)) return;
    annotations = event.data.annotations.slice(0, 200).filter((annotation) => annotation
      && ["id", "quote", "prefix", "suffix"].every((key) => typeof annotation[key] === "string"));
    if (typeof event.data.focus === "string" && event.data.focus !== focused) focus = focused = event.data.focus;
    apply();
  });
  document.addEventListener("bibliotheca:rendered", apply);
  document.addEventListener("mouseup", () => setTimeout(capture, 0));
  document.addEventListener("keyup", (event) => {
    if (event.key === "Shift" || event.key.startsWith("Arrow")) setTimeout(capture, 0);
  });
})()</script>`;

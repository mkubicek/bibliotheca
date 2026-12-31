/** Styles for the summary in the preview shell. It shares the comments' panel. */
export const summaryShellStyle =
  "#summary{padding:16px 16px 28px;font-size:.84rem;line-height:1.5}.summary-question{margin:0 0 6px;color:#61656b}.summary-answer{margin:0;font-size:1.02rem;font-weight:650;line-height:1.42}.summary-note{margin:12px 0 0;border-left:3px solid #d97706;padding:2px 0 2px 9px;font-size:.78rem}" +
  '#summary ol{margin:0;padding:0;list-style:none;counter-reset:point}.point{position:relative;counter-increment:point;padding:12px 0 0 24px}#summary>ol>.point{margin-top:14px;border-top:1px solid #8883}.point::before{content:counter(point);position:absolute;left:0;color:#777b82;font:600 .7rem/1.9 ui-monospace,SFMono-Regular,monospace}.point .point::before{content:"–"}' +
  "#summary>ol>.point>.point-text{font-weight:600}.point-text{margin:0}.point-links{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}.point-links button,.summary-actions button{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid #8886;border-radius:5px;padding:2px 8px;background:transparent;color:inherit;font-size:.74rem;line-height:1.5;cursor:pointer}.point-links q{opacity:.75}.point-links button:hover:enabled,.summary-actions button:hover{background:#8882}.point-links button[aria-current]{border-color:#d97706;background:#facc1540}.point-links button:disabled{opacity:.55;text-decoration:line-through;cursor:default}.point-links .more{border-color:transparent;padding-left:2px;font-weight:600}.more::before{content:'▸';display:inline-block;width:1.2em}.more[aria-expanded=true]::before{content:'▾'}" +
  ".summary-foot{margin:22px 0 0;color:#777b82;font-size:.72rem}.summary-actions{display:flex;gap:6px;margin-top:8px}" +
  "@media(pointer:coarse){.point-links button,.summary-actions button{min-height:44px;padding:0 12px;font-size:.84rem}.point-links{gap:8px}}";

export const summaryShellDark =
  ".summary-question,.summary-foot,.point::before{color:#bbb}";

/**
 * Runs inside the preview shell's script and uses its variables. Guests are sent
 * no summary, so for them neither the button nor the panel appears.
 */
export const summaryShellScript = `
  // The passage last looked up. It stays highlighted until the panel is closed.
  let lookedUp = null;

  function sourceAnnotation() {
    const source = lookedUp && currentData.summary?.sources[lookedUp];
    return source ? [{ id: lookedUp, quote: source.quote, prefix: source.prefix, suffix: source.suffix }] : [];
  }

  function markSource() {
    for (const button of document.querySelectorAll("#summary [data-source]"))
      if (button.dataset.source === lookedUp) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
  }

  function lookUp(id) {
    lookedUp = id;
    markSource();
    makeWay();
    sendAnnotations(id);
  }

  /** From the highlight back to the point that refers to it. */
  function openSource(id) {
    showPanel("summary");
    const button = document.querySelector('#summary [data-source="' + CSS.escape(id) + '"]');
    for (let list = button?.closest("ol[hidden]"); list; list = list.closest("ol[hidden]")) unfold(list, true);
    button?.scrollIntoView({ block: "center" });
  }

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function unfold(list, open) {
    list.hidden = !open;
    list.previousElementSibling.querySelector(".more").setAttribute("aria-expanded", String(open));
  }

  function pointItem(point) {
    const item = make("li", "point");
    const links = make("div", "point-links");
    for (const id of point.sources) {
      const source = currentData.summary.sources[id];
      if (!source) continue;
      const words = source.quote.replace(/\\s+/g, " ");
      // The page or chapter says enough only where one passage of it is meant.
      const enough = source.label && Object.values(currentData.summary.sources).filter((other) => other.label === source.label).length === 1;
      const button = make("button", "", source.label && source.label + (enough ? "" : " "));
      if (!enough) button.append(make("q", "", words.length > 48 ? words.slice(0, 48).trim() + "…" : words));
      button.type = "button";
      button.dataset.source = id;
      button.disabled = source.detached;
      button.title = source.detached ? "This passage is not in the current version: “" + words + "”" : "“" + words + "”";
      button.addEventListener("click", () => lookUp(id));
      links.append(button);
    }
    item.append(make("p", "point-text", point.text), links);
    if (point.points?.length) {
      const list = pointList(point.points);
      const more = make("button", "more", point.points.length === 1 ? "1 supporting point" : point.points.length + " supporting points");
      more.type = "button";
      more.addEventListener("click", () => unfold(list, list.hidden));
      links.append(more);
      item.append(list);
      unfold(list, false);
    }
    return item;
  }

  function pointList(points) {
    const list = make("ol");
    list.append(...points.map(pointItem));
    return list;
  }

  function renderSummary() {
    const { summary, artifact } = currentData;
    const root = document.getElementById("summary");
    root.replaceChildren();
    document.getElementById("summaryToggle").classList.toggle("hidden", !summary);
    if (!summary) return;
    if (summary.question) root.append(make("p", "summary-question", summary.question));
    root.append(make("p", "summary-answer", summary.answer));
    if (summary.revision !== artifact.revision)
      root.append(make("p", "summary-note", "Written for version " + summary.revision + ". This is version " + artifact.revision + ", so it may be out of date."));
    root.append(pointList(summary.points));
    root.append(make("p", "summary-foot", "Written by " + summary.author + " · " + when(summary.createdAt) + ". Only you see it."));
    const actions = make("div", "summary-actions");
    if (root.querySelector("ol[hidden]")) {
      const all = make("button", "", "Expand all");
      all.type = "button";
      all.addEventListener("click", () => {
        const open = Boolean(root.querySelector("ol[hidden]"));
        for (const list of root.querySelectorAll(".point > ol")) unfold(list, open);
        all.textContent = open ? "Collapse all" : "Expand all";
      });
      actions.append(all);
    }
    if (currentData.previewGrants?.annotation) {
      const remove = make("button", "", "Delete");
      remove.type = "button";
      // This frame may not open a dialog, so the button asks itself.
      remove.addEventListener("click", () => {
        if (remove.dataset.sure) return deleteSummary(remove);
        remove.dataset.sure = "1";
        remove.textContent = "Delete this summary?";
        setTimeout(() => {
          delete remove.dataset.sure;
          remove.textContent = "Delete";
        }, 4000);
      });
      actions.append(remove);
    }
    root.append(actions);
  }

  async function deleteSummary(button) {
    button.disabled = true;
    const result = await fetch(slugPath + "/owner-summary", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", grant: currentData.previewGrants.annotation, createdAt: currentData.summary.createdAt }),
    }).catch(() => null);
    button.disabled = false;
    if (!result?.ok) {
      button.textContent = "Not deleted. Reopen and try again";
      return;
    }
    currentData.summary = null;
    lookedUp = null;
    showPanel(null);
    renderSummary();
    sendAnnotations();
  }
`;

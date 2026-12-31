/**
 * Runs inside the preview shell's script and uses its variables. It shows the
 * place a link leads to, and passes a pressed link to the library, which alone
 * can open another artifact. Guests know no library, so for them it does nothing.
 */
export const linkShellStyle =
  ".has-back .topbar{padding-left:54px}@media(pointer:coarse){.has-back .topbar{padding-left:60px}}" +
  ".link-note{position:absolute;z-index:3;left:12px;right:12px;bottom:12px;max-width:520px;margin:auto;border:1px solid #fff6;border-radius:8px;padding:10px 14px;background:#17191d;color:#fff;font-size:.84rem;line-height:1.45;box-shadow:0 4px 14px #0005}";

export const linkShellScript = `
  // The saved copy is given its goal with the document, a served one by its link.
  const goal = (name) => (sample ? currentData.goal?.[name] : previewGrant && fragment.get(name)) || null;
  let linked = null, linkedPage = 0;

  function readGoal() {
    document.body.classList.toggle("has-back", goal("back") === "1");
    if (sample && goal("comment")) {
      focusComment = picked = goal("comment");
      unseen = true;
    }
    const quote = goal("quote");
    if (quote) linked = { id: "linked", quote, prefix: "", suffix: "" };
    else if (currentData.artifact.fileType === "pdf") linkedPage = Math.floor(Number(goal("page"))) || 0;
  }

  function dropLinked() {
    linked = null;
    document.getElementById("linkNote").classList.add("hidden");
    sendAnnotations();
  }

  let hiding = 0;
  /** For a link and for a reference in the summary. */
  function passageMissing(id) {
    const passage = id === "linked" ? linked : currentData.summary?.sources[id];
    if (!passage) return;
    const note = document.getElementById("linkNote");
    note.textContent = "The linked passage is not in this version: “" + passage.quote + "”";
    note.classList.remove("hidden");
    clearTimeout(hiding);
    hiding = setTimeout(() => note.classList.add("hidden"), 12000);
  }

  function followLink(href) {
    // A script in the document can ask for this too, but not without a press.
    if (!currentData.libraryUrl || typeof href !== "string" || navigator.userActivation?.isActive === false) return;
    if (!href.startsWith(currentData.libraryUrl + "/?")) return;
    if (parent === window) window.open(href, "_blank", "noopener");
    else parent.postMessage({ type: "bibliotheca:link", search: new URL(href).search }, "*");
  }
`;

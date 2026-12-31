import { documentTypes } from "./documents/formats.js";
import { linkShellScript, linkShellStyle } from "./link-shell.js";
import { readingShellScript } from "./reading-shell.js";
import {
  summaryShellDark,
  summaryShellScript,
  summaryShellStyle,
} from "./summary-shell.js";
import { threadShellScript, threadShellStyle } from "./thread-shell.js";
import { viewerLayoutStyle } from "./viewer-layout.js";
export function renderShareShell(sample?: { logo: string; data: unknown }) {
  const script = sample
    ? `<script type="application/json" id="offline-sample">${JSON.stringify(sample.data).replaceAll("<", "\\u003c")}</script><script>${shareShellScript}</script>`
    : '<script src="/share-shell.js" defer></script>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <link rel="icon" type="image/svg+xml" href="${sample?.logo ?? "/favicon.svg"}">
  <title>Artifact preview</title>
  <style>
    :root{color-scheme:light;font-family:"Avenir Next","Segoe UI",sans-serif;background:#fff;color:#15171a}
    *{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden}button,a{font:inherit}.hidden{display:none!important}
    .status{display:grid;min-height:100%;place-items:center;padding:24px;background:#f4f4f1;color:#61656b;font-size:.92rem}
    /* Opening usually takes a moment only, so nothing is drawn unless it drags. */
    .status:empty::after{content:"";width:22px;height:22px;border:2px solid;border-right-color:transparent;border-radius:50%;animation:turn .8s linear infinite,late 0s 1s backwards}@keyframes turn{to{transform:rotate(1turn)}}@keyframes late{from{visibility:hidden}}
    .action[aria-disabled=true],.comment-form :disabled{opacity:.5;cursor:not-allowed}
    #artifact{height:100%}.topbar{height:48px;display:flex;align-items:center;gap:16px;padding:0 10px 0 16px;border-bottom:1px solid #d4d4d4;background:#f5f5f5;color:#171717}.admin-embedded .topbar{padding-right:54px}
    .identity{display:flex;min-width:0;align-items:center;gap:10px}.identity h1{overflow:hidden;margin:0;font-size:.88rem;font-weight:650;letter-spacing:-.01em;text-overflow:ellipsis;white-space:nowrap}.type{flex:none;border:1px solid #c7c7c7;border-radius:4px;padding:2px 5px;background:#fff;color:#525252;font:600 .6rem/1.2 ui-monospace,SFMono-Regular,monospace;letter-spacing:.08em;text-transform:uppercase}.meta{display:none;color:#737373;font-size:.72rem;white-space:nowrap}
    .toolbar{display:flex;flex:none;align-items:center;gap:4px;margin-left:auto}.action{display:inline-flex;height:32px;align-items:center;gap:7px;border:0;border-radius:5px;padding:0 9px;background:transparent;color:#404040;text-decoration:none;cursor:pointer;transition:background .14s,color .14s}.action:hover,.action:focus-visible{background:#e5e5e5;color:#171717;outline:none}.action svg{width:15px;height:15px;stroke:currentColor}.count{min-width:18px;border-radius:9px;padding:1px 5px;background:#d4d4d4;color:#262626;font:600 .66rem/1.35 ui-monospace,SFMono-Regular,monospace;text-align:center}
    .workspace{display:flex;height:calc(100% - 48px);min-width:0;background:#e9e9e5}.preview-pane{min-width:0;flex:1;position:relative}.preview{display:block;width:100%;height:100%;border:0;background:#fff}.download-only{display:grid;height:100%;place-items:center;padding:24px;color:#686c73;text-align:center}
    .comments-panel{width:0;flex:none;overflow:hidden;border-left:0 solid #d9d9d5;background:#f7f7f4;visibility:hidden;transition:width .2s ease,border-width .2s ease,visibility .2s}.comments-open .comments-panel{visibility:visible;transition-property:width,border-width;width:min(390px,42vw);border-left-width:1px}.comments-inner{display:grid;width:min(390px,42vw);height:100%;grid-template-rows:48px minmax(0,1fr) auto}.comments-header{display:flex;align-items:center;justify-content:space-between;padding:0 12px 0 16px;border-bottom:1px solid #deded9}.comments-header h2{margin:0;font-size:.82rem;font-weight:700;letter-spacing:.02em}.icon-button{display:grid;width:30px;height:30px;place-items:center;border:0;border-radius:5px;background:transparent;color:#60646b;cursor:pointer}.icon-button:hover,.icon-button:focus-visible{background:#e8e8e3;color:#17191d;outline:none}.icon-button svg{width:16px;height:16px;stroke:currentColor}
    .comments-list{overflow:auto;padding:4px 16px 20px}.empty{margin:24px 0;color:#777b82;font-size:.82rem}.comment{padding:14px 0;border-bottom:1px solid #e0e0db;white-space:pre-wrap}.comment-meta{margin-bottom:6px;color:#777b82;font:600 .66rem/1.4 ui-monospace,SFMono-Regular,monospace;letter-spacing:.02em}.comment-body{font-size:.84rem;line-height:1.5}${threadShellStyle}.comment.focused{margin:0 -8px;border-left:3px solid #d97706;padding-left:8px;padding-right:8px}.annotation-reference{margin:0 0 8px;border-left:2px solid #737373;padding:6px 8px;background:#e5e5e5;color:#262626;font-size:.72rem;line-height:1.4}.annotation-detached{display:block;margin-top:4px;color:#525252;font:600 .61rem/1.3 ui-monospace,SFMono-Regular,monospace;text-transform:uppercase}.unverified{color:#525252}
    .comment-form,.annotation-form{display:grid;gap:8px;padding:12px 16px 16px;border-top:1px solid #deded9;background:#f1f1ed}.comment-form input,.comment-form textarea,.annotation-form textarea{width:100%;border:1px solid #d0d0ca;border-radius:5px;background:#fff;color:#17191d;font:inherit;font-size:.8rem;outline:none}.comment-form input{height:34px;padding:0 9px}.comment-form textarea,.annotation-form textarea{min-height:68px;padding:8px 9px;resize:vertical}.comment-form input:focus,.comment-form textarea:focus,.annotation-form textarea:focus{border-color:#717780;box-shadow:0 0 0 2px rgba(0,0,0,.12)}.selection-label{color:#777b82;font:600 .64rem/1.3 ui-monospace,SFMono-Regular,monospace;letter-spacing:.05em;text-transform:uppercase}.selection-quote{max-height:80px;overflow:auto;margin:0;border-left:2px solid #737373;padding:7px 9px;background:#e5e5e5;color:#262626;font-size:.76rem;line-height:1.45}.submit{height:34px;border:0;border-radius:5px;background:#17191d;color:#fff;font-size:.78rem;font-weight:650;cursor:pointer}.submit:disabled{cursor:wait;opacity:.55}
    .form-actions{display:flex;justify-content:flex-end;gap:8px}.form-actions .submit{padding:0 16px}.form-actions .action{font-size:.78rem}.comment.anchored{cursor:pointer}.anchored .annotation-reference:hover{border-left-color:#d97706}
    @media(max-width:720px){.meta{display:none}.action-label{display:none}.action{width:34px;justify-content:center;padding:0}.comments-open .comments-panel{position:absolute;z-index:5;right:0;bottom:0;width:min(100%,390px);height:calc(100% - 48px);box-shadow:-16px 0 40px rgba(0,0,0,.18)}.comments-inner{width:min(100vw,390px)}.type{display:none}}
    ${summaryShellStyle}
    ${linkShellStyle}
    ${viewerLayoutStyle}
  </style>
  <style id="dark-style" media="(prefers-color-scheme: dark)">
    .identity img{filter:invert(1)}:root,.status,.topbar,.workspace,.comments-panel,.comment-form,.annotation-form{color-scheme:dark;background:#191a1e;color:#eee}.comment-form input,.comment-form textarea,.annotation-form textarea,.action:hover,.icon-button:hover,.selection-quote,.annotation-reference{background:#303136;color:#fff}.action,.icon-button,.comment-meta,.empty,.unverified,.selection-label,.download-only,.annotation-detached{color:#ccc}.submit{background:#eee;color:#171717}${summaryShellDark}
  </style>
</head>
<body>
  <section id="status" class="status"></section>
  <div id="artifact" class="hidden">
    <header class="topbar">
      <div class="identity"><img src="${sample?.logo ?? "/bibliotheca.svg"}" alt="Bibliotheca" width="24" height="24"><h1 id="title"></h1><span id="type" class="type"></span><span id="meta" class="meta"></span></div>
      <nav class="toolbar" aria-label="Artifact actions">
        <a id="open" href="#" class="action" target="_blank" rel="noopener noreferrer" aria-label="Open directly"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg><span class="action-label">Open</span></a>
        <a id="download" href="#" class="action" aria-label="Download"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/></svg><span class="action-label">Download</span></a>
        <button id="summaryToggle" aria-label="Summary" class="action hidden" type="button" aria-expanded="false" aria-controls="summaryPanel"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M12 3 2 21h20zM8 10.5h8M5 16h14"/></svg><span class="action-label">Summary</span></button>
        <button id="commentsToggle" aria-label="Comments" class="action" type="button" aria-expanded="false" aria-controls="commentsPanel"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/></svg><span class="action-label">Comments</span><span id="commentCount" class="count">0</span></button>
      </nav>
    </header>
    <div class="workspace">
      <main class="preview-pane"><iframe id="preview" name="artifact-preview" class="preview" sandbox="allow-scripts" title="Artifact preview"></iframe><div id="downloadOnly" class="download-only hidden">This artifact is available as a download.</div><p id="linkNote" class="link-note hidden" role="status"></p></main>
      <aside id="summaryPanel" class="comments-panel" aria-hidden="true" aria-label="Summary" hidden>
        <div class="comments-inner">
          <header class="comments-header"><h2>Summary</h2><button id="summaryClose" class="icon-button" type="button" aria-label="Close summary"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button></header>
          <div id="summary" class="comments-list"></div>
        </div>
      </aside>
      <aside id="commentsPanel" class="comments-panel" aria-hidden="true">
        <div class="comments-inner">
          <header class="comments-header"><h2>Comments</h2><button id="commentsClose" class="icon-button" type="button" aria-label="Close comments"><svg viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button></header>
          <div id="comments" class="comments-list"></div>
          <form id="annotationForm" class="annotation-form hidden"><span class="selection-label">Selected text</span><blockquote id="selectedQuote" class="selection-quote"></blockquote><textarea id="annotationBody" maxlength="5000" required placeholder="Add an annotation"></textarea><div class="form-actions"><button id="annotationCancel" class="action" type="button">Cancel</button><button class="submit" type="submit">Save annotation</button></div></form>
          <form id="commentForm" class="comment-form hidden"><input id="displayName" maxlength="80" required placeholder="Display name (unverified)"><textarea id="commentBody" maxlength="5000" required placeholder="Add a plain-text comment"></textarea><button class="submit" type="submit">Post comment</button></form>
        </div>
      </aside>
    </div>
  </div>
  ${script}
</body>
</html>`;
}

export const shareShellScript = `(() => {
  "use strict";
  const sample = document.getElementById("offline-sample");
  const status = document.getElementById("status");
  const artifactRoot = document.getElementById("artifact");
  const slugPath = location.pathname;
  const fragment = new URLSearchParams(location.hash.slice(1));
  const shareToken = fragment.get("t");
  const previewGrant = fragment.get("preview");
  const theme = previewGrant ? fragment.get("theme") : null;
  function applyTheme(value) {
    if (value === "dark" || value === "light")
      document.getElementById("dark-style").media = value === "dark" ? "all" : "not all";
  }
  applyTheme(theme);
  let currentData = null;
  let currentComments = [];
  let pendingSelection = null;
  // Set by a private link to one comment.
  let focusComment = fragment.get("comment");
  // The comment picked by a link or a click, and whether the list still has to show it.
  let picked = focusComment;
  let unseen = Boolean(focusComment);
  if (fragment.get("admin") === "1") document.body.classList.add("admin-embedded");

  function showUnavailable() {
    status.textContent = "This share link is invalid, expired, or revoked.";
  }

  // The comments and the summary take turns in one place beside the document.
  let shownPanel = null;
  function showPanel(name) {
    shownPanel = name;
    artifactRoot.classList.toggle("comments-open", Boolean(name));
    for (const each of ["comments", "summary"]) {
      const panel = document.getElementById(each + "Panel");
      document.getElementById(each + "Toggle").setAttribute("aria-expanded", String(each === name));
      panel.setAttribute("aria-hidden", String(each !== name));
      // While it closes, the panel that was open stays to be seen closing.
      if (name) panel.hidden = each !== name;
    }
  }
  const setCommentsOpen = (open) => showPanel(open ? "comments" : null);
  for (const name of ["comments", "summary"]) {
    document.getElementById(name + "Toggle").addEventListener("click", () => showPanel(shownPanel === name ? null : name));
    document.getElementById(name + "Close").addEventListener("click", () => {
      showPanel(null);
      if (name !== "summary" || !lookedUp) return;
      lookedUp = null;
      markSource();
      sendAnnotations();
    });
  }
  // On a phone the panel covers the document.
  function makeWay() {
    if (getComputedStyle(document.getElementById(shownPanel + "Panel")).position === "absolute") showPanel(null);
  }

  ${threadShellScript}
  ${readingShellScript}
  ${summaryShellScript}
  ${linkShellScript}
  // Asked for by a press, and again once the document is there to show it.
  let revealed;
  function sendAnnotations(reveal) {
    const iframe = document.getElementById("preview");
    if (!iframe.contentWindow) return;
    if (typeof reveal === "string") {
      revealed = reveal;
      jumped();
    }
    iframe.contentWindow.postMessage({
      type: "bibliotheca:annotations",
      canAnnotate: Boolean(currentData?.previewGrants?.annotation),
      reveal: typeof reveal === "string" ? reveal : undefined,
      focus: linked?.id || currentComments.find((item) => item.id === focusComment)?.threadId || focusComment,
      // The passage looked up comes first: the frame takes a limited number.
      annotations: (linked ? [linked] : []).concat(sourceAnnotation(), currentComments
        // A resolved thread is highlighted only when a link asks for it.
        .filter((item) => item.annotation && !item.annotation.detached && (!item.resolved || item.id === focusComment || item.id === picked))
        .map((item) => ({ id: item.id, quote: item.annotation.quote, prefix: item.annotation.prefix, suffix: item.annotation.suffix }))),
    }, "*");
  }

  function pick(id) {
    picked = id;
    for (const section of document.querySelectorAll(".comment"))
      section.classList.toggle("focused", section.dataset.id === id);
    document.querySelector(".comment.focused")?.scrollIntoView({ block: "nearest" });
  }

  function showInDocument(id) {
    pick(id);
    makeWay();
    sendAnnotations(id);
  }

  function closeAnnotationForm() {
    pendingSelection = null;
    document.getElementById("annotationForm").classList.add("hidden");
  }
  document.getElementById("annotationCancel").addEventListener("click", closeAnnotationForm);

  addEventListener("keydown", (event) => {
    if (event.target.tagName !== "TEXTAREA") return;
    if (event.key === "Escape" && event.target.id === "annotationBody") closeAnnotationForm();
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    const send = event.target.form.querySelector("button[type=submit]");
    if (!send.disabled) send.click();
  });

  addEventListener("message", (event) => {
    const iframe = document.getElementById("preview");
    const value = event.data;
    if (event.source !== iframe.contentWindow) return;
    if (value?.type === "bibliotheca:place" && currentData?.reading !== undefined) {
      placeChanged(value);
      return;
    }
    if (value?.type === "bibliotheca:open" && currentComments.some((item) => item.id === value.id)) {
      setCommentsOpen(true);
      pick(value.id);
      return;
    }
    if (value?.type === "bibliotheca:link") return followLink(value.href);
    if (value?.type === "bibliotheca:missing") return passageMissing(value.id);
    if (value?.type === "bibliotheca:open" && value.id === "linked") return dropLinked();
    if (value?.type === "bibliotheca:open" && value.id === lookedUp) {
      openSource(value.id);
      return;
    }
    if (value?.type !== "bibliotheca:selection" || !currentData?.previewGrants?.annotation) return;
    if (typeof value.quote !== "string" || typeof value.prefix !== "string" || typeof value.suffix !== "string" || value.quote.length < 1 || value.quote.length > 2000 || value.prefix.length > 200 || value.suffix.length > 200) return;
    pendingSelection = { quote: value.quote, prefix: value.prefix, suffix: value.suffix };
    document.getElementById("selectedQuote").textContent = value.quote;
    document.getElementById("annotationForm").classList.remove("hidden");
    setCommentsOpen(true);
    document.getElementById("annotationBody").focus();
  });

  function submitGrant(endpoint, grant, target, field = "grant") {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = slugPath + endpoint;
    form.target = target;
    form.hidden = true;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = field;
    input.value = grant;
    form.append(input);
    document.body.append(form);
    form.submit();
    window.setTimeout(() => form.remove(), 0);
  }

  async function exchange() {
    if (!shareToken && !previewGrant) return null;
    history.replaceState(null, "", location.pathname);
    const body = shareToken ? { token: shareToken } : { previewGrant };
    const response = await fetch(slugPath + "/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("invalid");
    // A share link only needs the cookie this set; the page reads the rest itself.
    return previewGrant ? response.json() : null;
  }

  function when(value) {
    return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function renderComments(items) {
    currentComments = items;
    const root = document.getElementById("comments");
    const scrolled = root.scrollTop;
    document.getElementById("commentCount").textContent = String(items.length);
    root.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "No comments yet.";
      root.append(empty);
      sendAnnotations();
      return;
    }
    for (const item of orderByThread(items)) {
      const section = document.createElement("section");
      section.className = "comment";
      const meta = document.createElement("div");
      meta.className = "comment-meta";
      meta.textContent = item.displayName + " · " + when(item.createdAt);
      if (item.authorType === "guest") {
        const marker = document.createElement("span");
        marker.className = "unverified";
        marker.textContent = " · unverified";
        meta.append(marker);
      }
      const body = document.createElement("div");
      body.className = "comment-body";
      body.textContent = item.body;
      section.append(meta);
      if (item.annotation) {
        const reference = document.createElement("blockquote");
        reference.className = "annotation-reference";
        reference.textContent = item.annotation.quote;
        if (!item.annotation.detached) {
          reference.tabIndex = 0;
          reference.setAttribute("role", "button");
          reference.title = "Show in the document";
          reference.addEventListener("keydown", (event) => {
            if (event.key === "Enter") showInDocument(item.id);
          });
          section.classList.add("anchored");
          section.addEventListener("click", (event) => {
            if (!event.target.closest("button,textarea,form,a") && getSelection().isCollapsed) showInDocument(item.id);
          });
        }
        if (item.annotation.detached) {
          const detached = document.createElement("span");
          detached.className = "annotation-detached";
          detached.textContent = "Previous artifact version";
          reference.append(detached);
        }
        section.append(reference);
      }
      section.append(body);
      decorateThread(section, item);
      section.dataset.id = item.id;
      if (item.id === picked) section.classList.add("focused");
      root.append(section);
    }
    root.scrollTop = scrolled;
    if (unseen && root.querySelector(".focused")) {
      unseen = false;
      setCommentsOpen(true);
      root.querySelector(".focused").scrollIntoView({ block: "nearest" });
    }
    sendAnnotations();
  }

  function configurePreview(data) {
    const iframe = document.getElementById("preview");
    const previewable = ["html", "markdown", "png", "jpeg", ...${JSON.stringify(documentTypes)}].includes(data.artifact.fileType);
    iframe.addEventListener("load", () => {
      restorePlace();
      sendAnnotations(revealed);
    });
    awaitPlace(iframe);
    if (!previewable) {
      iframe.classList.add("hidden");
      document.getElementById("downloadOnly").classList.remove("hidden");
      return;
    }
    if(sample){
      iframe.srcdoc=data.document;
      return;
    }
    if (data.previewGrants) {
      const mode = theme === "light" || theme === "dark" ? "?theme=" + theme : "";
      submitGrant("/preview-content" + mode, data.previewGrants.embedded, "artifact-preview");
    } else if (!window.isSecureContext && location.protocol === "http:") {
      // A plain HTTP iframe GET lacks Fetch Metadata and looks like a direct visit.
      submitGrant("/preview-content", data.csrfToken, "artifact-preview", "csrfToken");
    } else {
      iframe.src = slugPath + "/content";
    }
  }

  function configureActions(data) {
    const open = document.getElementById("open");
    const download = document.getElementById("download");
    if(sample){
      for (const link of [open, download]) {
        link.removeAttribute("href");
        link.setAttribute("role", "link");
        link.setAttribute("aria-disabled", "true");
      }
      return;
    }
    if (!data.previewGrants) {
      open.href = slugPath;
      download.href = slugPath + "/download";
      return;
    }
    open.href = slugPath + "#preview=" + encodeURIComponent(data.previewGrants.direct) + (theme === "dark" || theme === "light" ? "&theme=" + theme : "");
    download.addEventListener("click", (event) => {
      event.preventDefault();
      submitGrant("/preview-download", data.previewGrants.download, "_blank");
    });
  }

  function renderArtifact(data) {
    currentData = data;
    status.classList.add("hidden");
    artifactRoot.classList.remove("hidden");
    document.title = data.artifact.title + " · Bibliotheca";
    document.getElementById("title").textContent = data.artifact.title;
    document.getElementById("type").textContent = data.artifact.fileType;
    document.getElementById("meta").textContent = "Updated " + when(data.artifact.updatedAt);
    readGoal();
    configureActions(data);
    configurePreview(data);
    renderComments(data.comments);
    renderSummary();
    if (data.summary && goal("summary") === "1") showPanel("summary");
    const annotationForm = document.getElementById("annotationForm");
    if (data.previewGrants?.annotation) {
      annotationForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!pendingSelection) return;
        const submit = annotationForm.querySelector("button[type=submit]");
        submit.disabled = true;
        const result = await fetch(slugPath + "/owner-annotations", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grant: data.previewGrants.annotation, body: document.getElementById("annotationBody").value, annotation: pendingSelection }),
        });
        submit.disabled = false;
        if (!result.ok) {
          alert(result.status === 404
            ? "The annotation permission expired or the artifact URL changed. Reopen the preview and try again."
            : "Annotation could not be saved.");
          return;
        }
        const created = (await result.json()).comment;
        pendingSelection = null;
        document.getElementById("annotationBody").value = "";
        annotationForm.classList.add("hidden");
        renderComments([...currentComments, created]);
      });
    }
    const form = document.getElementById("commentForm");
    if (sample) {
      // The owner's saved copy has no use for the guests' form.
      if (data.saved) return;
      for (const control of form.elements) control.disabled = true;
      form.classList.remove("hidden");
      return;
    }
    if (!data.canComment) return;
    form.classList.remove("hidden");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector("button[type=submit]");
      submit.disabled = true;
      const result = await fetch(slugPath + "/comments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": data.csrfToken },
        body: JSON.stringify({ displayName: document.getElementById("displayName").value, body: document.getElementById("commentBody").value }),
      });
      submit.disabled = false;
      if (!result.ok) {
        alert(result.status === 429 ? "Please wait before posting again." : "Comment could not be posted.");
        return;
      }
      document.getElementById("commentBody").value = "";
      const refreshed = await fetch(slugPath + "/meta", { credentials: "same-origin" });
      if (refreshed.ok) renderComments((await refreshed.json()).comments);
    });
  }

  async function load() {
    if(sample){
      document.body.classList.add("admin-embedded");
      const data = JSON.parse(sample.textContent);
      applyTheme(data.theme);
      renderArtifact(data);
      return;
    }
    try {
      const previewData = await exchange();
      if (previewData) {
        renderArtifact(previewData);
        return;
      }
    } catch {
      showUnavailable();
      return;
    }
    const response = await fetch(slugPath + "/meta", { credentials: "same-origin" });
    if (!response.ok) {
      showUnavailable();
      return;
    }
    renderArtifact(await response.json());
  }
  load().catch(showUnavailable);
})();`;

export const shareShellHtml = renderShareShell();

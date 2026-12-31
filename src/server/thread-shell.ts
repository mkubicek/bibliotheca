/** Styles for threads in the preview shell. */
export const threadShellStyle =
  ".comment.reply{margin-left:14px;border-left:2px solid #9996;padding-left:10px}.comment.resolved{opacity:.55}.thread-badge{display:inline-block;margin:0 0 6px;border-radius:4px;padding:1px 6px;background:#d97706;color:#fff;font:600 .62rem/1.5 ui-monospace,SFMono-Regular,monospace;text-transform:uppercase}.thread-badge.done{background:#8885}.thread-actions{display:flex;gap:10px;margin-top:6px}.thread-actions button{border:0;background:none;padding:0;color:inherit;opacity:.65;font-size:.72rem;text-decoration:underline;cursor:pointer}.form-problem{margin:0;font-size:.76rem;font-weight:650;line-height:1.4}.thread-reply{display:grid;gap:6px;margin-top:6px}.thread-reply textarea{min-height:52px;width:100%;border:1px solid #9996;border-radius:5px;padding:6px 8px;background:transparent;color:inherit;font:inherit;font-size:.8rem}";

/**
 * Runs inside the preview shell's script and uses its variables. Guests are
 * sent no threads and no grant, so for them every comment stands alone.
 */
export const threadShellScript = `
  function threadOf(item) { return item.threadId || item.id; }

  // Each thread's first comment, then its replies, oldest thread first.
  function orderByThread(items) {
    const threads = new Map();
    for (const item of items) {
      const thread = threads.get(threadOf(item)) || [];
      thread[item.id === threadOf(item) ? "unshift" : "push"](item);
      threads.set(threadOf(item), thread);
    }
    return [...threads.values()].flat();
  }

  // The owner, with a server to ask or a copy that keeps what they write.
  const mayComment = () => Boolean(currentData?.previewGrants?.annotation || currentData?.saved);

  // The library around this page keeps it, and says so once it is stored.
  function keep(comment) {
    return new Promise((resolve, reject) => {
      const refuse = () => reject(new Error("Not saved: there is no connection. Your text is still here, so try again later."));
      if (parent === window) return refuse();
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (event) => (event.data === true ? resolve() : refuse());
      setTimeout(refuse, 10000);
      parent.postMessage({ type: "bibliotheca:comment", comment }, "*", [port2]);
    });
  }

  // Without an answer in time, or with one from a proxy whose server is gone.
  async function ask(comment) {
    try {
      const result = await fetch(slugPath + (comment.threadId ? "/owner-threads" : "/owner-annotations"), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant: currentData.previewGrants.annotation, ...(comment.threadId && { action: "reply" }), ...comment }),
        signal: AbortSignal.timeout?.(15000),
      });
      if (result.status >= 500) return null;
      return { status: result.status, ...(result.ok && (await result.json())) };
    } catch {
      return null;
    }
  }

  // Pressing again sends the same ID while the text is the same, so that a
  // comment whose answer was lost is not saved twice.
  let attempt = {};

  // Saves what the owner wrote. If nobody answers, the installed app keeps it.
  async function write(written) {
    if (!written.body.trim()) throw new Error("Write something first.");
    const text = JSON.stringify(written);
    if (attempt.text !== text) attempt = { text, id: crypto.randomUUID?.() };
    const comment = { id: attempt.id, ...written };
    const answer = sample ? null : await ask(comment);
    if (answer?.status === 404) throw new Error("The permission to comment expired, or the comment or address is gone. Reopen the preview and try again.");
    if (answer?.status >= 400) throw new Error("This could not be saved.");
    if (!answer) await keep({ ...comment, version: currentData.artifact.updatedAt });
    attempt = {};
    renderComments(answer?.comments || [...currentComments, answer?.comment || { ...comment, displayName: "Owner", createdAt: new Date().toISOString(), pending: true }]);
  }

  // Shows on the form itself: iOS drops an alert from inside a frame.
  function submitWith(form, send) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      form.querySelector(".form-problem")?.remove();
      button.disabled = true;
      try {
        await send();
      } catch (error) {
        const problem = document.createElement("p");
        problem.className = "form-problem";
        problem.setAttribute("role", "alert");
        problem.textContent = error.message;
        (button.closest(".form-actions") || button).before(problem);
      }
      button.disabled = false;
    });
  }

  function threadAction(payload) {
    return fetch(slugPath + "/owner-threads", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: currentData.previewGrants.annotation, ...payload }),
    }).then(async (result) => {
      if (!result.ok) throw new Error("failed");
      renderComments((await result.json()).comments);
    }).catch(() => alert("That did not work. Reopen the preview and try again."));
  }

  function badge(section, text, done) {
    const element = document.createElement("span");
    element.className = done ? "thread-badge done" : "thread-badge";
    element.textContent = text;
    section.prepend(element);
  }

  function decorateThread(section, item) {
    const root = item.id === threadOf(item);
    if (!root) section.classList.add("reply");
    if (item.resolved) {
      section.classList.add("resolved");
      badge(section, "Resolved", true);
    } else if (item.needsDecision) badge(section, "Needs your decision");
    if (item.pending) return badge(section, "Not sent yet");
    if (!mayComment()) return;
    const actions = document.createElement("div");
    actions.className = "thread-actions";
    section.append(actions);
    const action = (label, run) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", run);
      actions.append(button);
      return button;
    };
    if (root) {
      action("Reply", () => {
        if (section.querySelector(".thread-reply")) return;
        const form = document.createElement("form");
        form.className = "thread-reply";
        const text = document.createElement("textarea");
        text.required = true;
        text.maxLength = 5000;
        text.placeholder = "Reply (only you and your agents see it)";
        const send = document.createElement("button");
        send.type = "submit";
        send.className = "submit";
        send.textContent = "Send reply";
        form.append(text, send);
        submitWith(form, () => write({ threadId: item.id, body: text.value }));
        section.append(form);
        text.focus();
      });
      if (!sample) action(item.resolved ? "Reopen" : "Resolve", () => threadAction({ action: "resolve", threadId: item.id, resolved: !item.resolved }));
    }
    // The rest needs the server.
    if (sample) return;
    const copy = action("Copy link", () => {
      const url = currentData.libraryUrl + "/?view=" + currentData.artifact.id + "&comment=" + item.id;
      const done = () => {
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy link"), 1500);
      };
      // Where the clipboard is refused, the link is shown to copy by hand.
      Promise.resolve(navigator.clipboard?.writeText(url)).then(done, () => prompt("Private link to this comment", url));
    });
    copy.title = "Private link: opens this comment for you, signed in";
    // A comment in upstream's table is deleted from the library, as before.
    if (item.authorType === "agent" || !root) action("Delete", () => threadAction({ action: "delete", entryId: item.id }));
  }
`;

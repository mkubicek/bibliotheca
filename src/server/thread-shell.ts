/** Styles for threads in the preview shell. */
export const threadShellStyle =
  ".comment.reply{margin-left:14px;border-left:2px solid #9996;padding-left:10px}.comment.resolved{opacity:.55}.thread-badge{display:inline-block;margin:0 0 6px;border-radius:4px;padding:1px 6px;background:#d97706;color:#fff;font:600 .62rem/1.5 ui-monospace,SFMono-Regular,monospace;text-transform:uppercase}.thread-badge.done{background:#8885}.thread-actions{display:flex;gap:10px;margin-top:6px}.thread-actions button{border:0;background:none;padding:0;color:inherit;opacity:.65;font-size:.72rem;text-decoration:underline;cursor:pointer}.thread-reply{display:grid;gap:6px;margin-top:6px}.thread-reply textarea{min-height:52px;width:100%;border:1px solid #9996;border-radius:5px;padding:6px 8px;background:transparent;color:inherit;font:inherit;font-size:.8rem}";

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
    if (!currentData?.previewGrants?.annotation) return;
    const actions = document.createElement("div");
    actions.className = "thread-actions";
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
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          send.disabled = true;
          threadAction({ action: "reply", threadId: item.id, body: text.value });
        });
        section.append(form);
        text.focus();
      });
      action(item.resolved ? "Reopen" : "Resolve", () => threadAction({ action: "resolve", threadId: item.id, resolved: !item.resolved }));
    }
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
    section.append(actions);
  }
`;

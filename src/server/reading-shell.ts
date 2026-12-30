/**
 * Runs inside the preview shell's script and uses its variables. It opens a
 * document where the owner left it and saves where they are. Guests get no
 * `reading` field, so for them nothing is asked of the viewer or stored.
 */
export const readingShellScript = `
  // The viewer answers once it has restored a place, then with every move.
  let following = false, unsaved = null, savingPlace = 0;
  // Following a comment is a look at it, not reading on. The place stays until
  // the reader has scrolled a screen away from where the jump led.
  let looking = false, from = 0;
  function jumped() { looking = true; }

  function restorePlace() {
    const frame = document.getElementById("preview");
    if (!currentData || currentData.reading === undefined) return;
    if (focusComment || linked || linkedPage) jumped();
    const place = linkedPage ? { at: linkedPage, part: 0 } : focusComment || linked ? null : currentData.reading?.place;
    frame.contentWindow.postMessage({ type: "bibliotheca:restore", place: place || null }, "*");
  }

  // Without this, the first page would show for a moment before the right one.
  function awaitPlace(frame) {
    if (focusComment || linked || !(currentData.reading || linkedPage)) return;
    frame.style.visibility = "hidden";
    setTimeout(() => (frame.style.visibility = ""), 1500);
  }

  function placeChanged({ place, screen, moved }) {
    if (!following) {
      following = true;
      document.getElementById("preview").style.visibility = "";
      return;
    }
    if (!moved) from = screen;
    if (!moved || (looking && Math.abs(screen - from) < 1)) return;
    looking = false;
    unsaved = { place, readAt: new Date().toISOString() };
    savingPlace ||= setTimeout(savePlace, 500);
  }

  function savePlace() {
    clearTimeout(savingPlace);
    savingPlace = 0;
    if (!unsaved) return;
    const reading = unsaved;
    unsaved = null;
    // The installed app keeps it as well, in case the connection is gone.
    if (parent !== window) parent.postMessage({ type: "bibliotheca:reading", reading }, "*");
    if (sample || !currentData.previewGrants?.annotation) return;
    fetch(slugPath + "/reading-place", {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: currentData.previewGrants.annotation, ...reading }),
    }).catch(() => {});
  }
  addEventListener("pagehide", savePlace);
`;

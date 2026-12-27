(() => {
  const ON = "1c0r0axs2q3";
  const OFF = "29ju5kjz451";
  const RESET = "1";

  function scramble(text) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  function setQuiet(on) {
    try {
      if (on) {
        localStorage.setItem("camPref", "quiet");
        localStorage.setItem("umami.disabled", "1");
      } else {
        localStorage.removeItem("camPref");
        localStorage.removeItem("umami.disabled");
      }
      return true;
    } catch { return false; }
  }

  function say(text) {
    const show = () => {
      const note = document.createElement("p");
      note.setAttribute("role", "status");
      note.textContent = text;
      note.style.cssText = "position:fixed;left:50%;bottom:4.5rem;transform:translateX(-50%);z-index:200;margin:0;padding:.7rem 1.1rem;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(8,10,15,.97);color:#f5f7fb;font-size:.8rem;white-space:nowrap";
      document.body.append(note);
      setTimeout(() => note.remove(), 5000);
    };
    if (document.body) show();
    else document.addEventListener("DOMContentLoaded", show, { once: true });
  }

  function readAddress() {
    if (location.hash.length < 2) return false;
    const code = scramble(location.hash.slice(1).toLowerCase());
    if (code !== ON && code !== OFF) return false;
    const on = code === ON;
    const saved = setQuiet(on);
    history.replaceState(history.state, "", location.pathname + location.search);
    say(!saved ? "couldn't save that here" : on ? "tracking is off in this browser" : "tracking is back on");
    return true;
  }

  try {
    if (localStorage.getItem("quietReset") !== RESET) {
      if (localStorage.getItem("camPref") === "quiet") setQuiet(false);
      localStorage.setItem("quietReset", RESET);
    }
  } catch {}
  try { if (localStorage.getItem("camPref") === "quiet") localStorage.setItem("umami.disabled", "1"); } catch {}
  readAddress();
  window.addEventListener("hashchange", event => {
    if (readAddress()) event.stopImmediatePropagation();
  });
})();

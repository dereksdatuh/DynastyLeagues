// Password screen for the Dynasty Engine. It shows before the Sleeper login; the engine's
// scripts only load once the password is right. The password isn't stored anywhere: this
// file keeps the SHA-256 fingerprint of a salted PBKDF2-SHA-256 key (600,000 rounds), and a
// device that ticks "Remember" keeps the derived key, not the password. It is a curtain, not
// encryption: the code and data files are still public in the repo and on the site.
// The league desk at /tf/ doesn't load this file and stays open.
(function () {
  const SCRIPTS = ["app.js", "managers.js", "auction.js"];
  const BUILD = "__BUILD__";
  const LOCK = { salt: "x/TzLdnb+jGqgLzxq1KUmA==", iter: 600000, check: "bcc5668c82847d8d90a0b4141e8c670e10dc10b4bcf07b79268234e4c388a3c6" };
  const STORE = "engine.unlock";
  const enc = new TextEncoder();
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function derive(pw) {
    const mat = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
    return crypto.subtle.deriveBits({ name: "PBKDF2", salt: b64(LOCK.salt), iterations: LOCK.iter, hash: "SHA-256" }, mat, 256);
  }
  const fits = async (bits) => hex(await crypto.subtle.digest("SHA-256", bits)) === LOCK.check;

  function load() {
    for (const s of SCRIPTS) {
      const el = document.createElement("script");
      el.src = `${s}?v=${BUILD}`;
      el.async = false; // keep their order
      document.body.appendChild(el);
    }
  }

  function screen() {
    const box = document.createElement("div");
    box.id = "lock";
    box.innerHTML = `<form id="lock-form" class="card" style="max-width:360px;margin:12vh auto;padding:24px;text-align:center">
      <h2 style="margin-top:0">Dynasty <span>Engine</span></h2>
      <p class="muted">This site is private. Enter the password.</p>
      <input id="lock-pw" type="password" autocomplete="current-password" aria-label="Password" required style="width:100%;margin:8px 0" />
      <label class="muted small" style="display:block;margin:6px 0"><input id="lock-keep" type="checkbox" checked /> Remember this device</label>
      <button type="submit" class="chip active">Unlock</button>
      <p id="lock-msg" class="muted small"></p></form>`;
    const hidden = [...document.body.children];
    hidden.forEach((e) => { e.dataset.lockHid = e.style.display; e.style.display = "none"; });
    document.body.appendChild(box);
    box.querySelector("#lock-form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const msg = box.querySelector("#lock-msg");
      msg.textContent = "Checking...";
      const bits = await derive(box.querySelector("#lock-pw").value);
      if (!(await fits(bits))) { msg.textContent = "Wrong password."; return; }
      if (box.querySelector("#lock-keep").checked) { try { localStorage.setItem(STORE, hex(bits)); } catch {} }
      box.remove();
      hidden.forEach((e) => { e.style.display = e.dataset.lockHid || ""; delete e.dataset.lockHid; });
      load();
    });
  }

  async function start() {
    let saved = null;
    try { saved = localStorage.getItem(STORE); } catch {}
    if (saved && /^[0-9a-f]{64}$/.test(saved)) {
      const bits = Uint8Array.from(saved.match(/../g), (h) => parseInt(h, 16)).buffer;
      if (await fits(bits)) return load();
      try { localStorage.removeItem(STORE); } catch {}
    }
    screen();
  }
  window.engineLock = { forget: () => { try { localStorage.removeItem(STORE); } catch {} location.reload(); } };
  start();
})();

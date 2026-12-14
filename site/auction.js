// ---------- The Trading Floor: slow auction startup board ----------
// The auction runs on League Tycoon, which has no public data feed, so this board runs
// on what the viewer logs here (one sale at a time or a pasted batch). The log lives in
// this browser only; Copy/Import moves it between devices or people.
//
// Prices: every player is valued with the engine values of the built league that uses
// the same scoring (superflex, TE 1.75 per catch, WR 1, RB 0.5 + 0.5 per first down), and
// each 2027 pick kicker (1.01-4.14) at its slot's rookie value (1.01 = Jeremiah Smith).
// The league's $7,000 is spread over the 336 assets that will sell (14 x 20 players plus
// the 56 picks): each gets $1 plus a share of the rest in proportion to its value above
// the 337th-best asset. Once sales are logged, "Live $" rescales what's left to the money
// teams still have to spend, so the board shows whether the room is running hot or cold.

const TF = {
  name: "The Trading Floor",
  teams: 14, budget: 500, regular: 20, kickerSpots: 4, picks: 56, firstCap: 3,
  source: "league-7", // built league with the same scoring and superflex settings
  guide: "https://tradingfloorbylaws.netlify.app/auction.html",
  store: "tf.auction",
};
const TF_SPOTS = TF.regular + TF.kickerSpots;
let tfData = null, tfLoading = null;
// The league on Sleeper, when the viewer has it: its members fill the team names (in
// roster order, so slot N is always the same team) and the viewer's own team is marked.
const tfLeague = { id: null, names: [], me: null, at: 0 };
const isTradingFloor = (entry) => /trading\s*floor/i.test(entry?.sleeper?.name || entry?.name || "");

// Called on every league switch: the auction board only shows for The Trading Floor.
function tfOnLeague(entry) {
  const btn = document.querySelector('.tabs button[data-tab="auction"]');
  if (!btn) return;
  const on = isTradingFloor(entry);
  btn.classList.toggle("hidden", !on);
  if (on) {
    const id = entry.sleeper?.league_id || null;
    if (id !== tfLeague.id) Object.assign(tfLeague, { id, names: [], me: null, at: 0 });
    btn.click();
  } else if (btn.classList.contains("active")) {
    document.querySelector('.tabs button[data-tab="rankings"]').click();
  }
}

async function tfSyncMembers() {
  if (!tfLeague.id || Date.now() - tfLeague.at < 60000) return;
  try {
    const [users, rosters] = await Promise.all([sleeperGet(`league/${tfLeague.id}/users`), sleeperGet(`league/${tfLeague.id}/rosters`)]);
    const byId = new Map((users || []).map((u) => [u.user_id, u]));
    const names = [], me = state.user?.user_id;
    let mine = null;
    for (const r of rosters || []) {
      const i = r.roster_id - 1;
      if (i < 0 || i >= TF.teams) continue;
      const u = byId.get(r.owner_id);
      names[i] = u ? (u.metadata?.team_name || u.display_name || "").trim() : "";
      if (me && (r.owner_id === me || (r.co_owners || []).includes(me))) mine = i;
    }
    Object.assign(tfLeague, { names, me: mine, at: Date.now() });
  } catch (e) { console.error(`trading floor members: ${e.message || e}`); }
}
const tfView = { pos: "ALL", q: "", sold: false, msg: "", pasteMsg: "" };

function tfLoad() {
  try { return Object.assign({ names: [], mine: null, sales: [], moves: [] }, JSON.parse(localStorageGet(TF.store) || "{}")); }
  catch { return { names: [], mine: null, sales: [], moves: [] }; }
}
function tfSave(s) { localStorageSet(TF.store, JSON.stringify(s)); }
const tfTeamName = (s, i) => (s.names[i] || "").trim() || `Team ${i + 1}`;
const tfPickLabel = (o) => `${Math.ceil(o / TF.teams)}.${String(((o - 1) % TF.teams) + 1).padStart(2, "0")}`;
const tfMoney = (n) => `$${Math.round(n).toLocaleString()}`;

// Every asset on the board with its value and planned price.
function tfAssets(d) {
  const players = d.players.filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && p.value > 0)
    .map((p) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team || "", age: p.age, value: p.value, kind: "player" }));
  // 2027 picks: stretch the source league's linear slot curve over 56 slots.
  const rd = d.rookie_draft || {};
  const board = (rd.board || []).filter((b) => b.round <= 4).sort((a, b) => a.overall - b.overall);
  const sv = board.map((b) => b.slot_value || b.pick_value || 0);
  const locked = (rd.class || []).find((c) => c.lock_overall === 1);
  const slotValue = (o) => {
    if (!sv.length) return 0;
    const x = 1 + ((o - 1) * (sv.length - 1)) / (TF.picks - 1), i = Math.floor(x) - 1, f = x - Math.floor(x);
    return sv[i] * (1 - f) + sv[Math.min(i + 1, sv.length - 1)] * f;
  };
  const picks = Array.from({ length: TF.picks }, (_, k) => {
    const o = k + 1, label = tfPickLabel(o);
    const v = o === 1 && locked ? Math.max(locked.value, slotValue(1)) : slotValue(o);
    return { id: `tf:${label}`, name: `2027 ${label} pick`, pos: "PICK", team: "", age: null, value: Math.round(v), kind: "pick", round: Math.ceil(o / TF.teams), overall: o,
      note: o === 1 && locked ? locked.name : "" };
  });
  const all = players.concat(picks).sort((a, b) => b.value - a.value);
  const n = TF.teams * TF.regular + TF.picks;
  const repl = all[n] ? all[n].value : 0;
  const pool = TF.teams * TF.budget - n;
  const over = all.slice(0, n).reduce((t, a) => t + Math.max(0, a.value - repl), 0) || 1;
  all.forEach((a, i) => { a.rank = i + 1; a.base = i < n ? 1 + (pool * Math.max(0, a.value - repl)) / over : 1; });
  return { all, byId: new Map(all.map((a) => [a.id, a])), repl, n };
}

// Each team's money, spots and picks from the log.
function tfTeams(s, A) {
  const teams = Array.from({ length: TF.teams }, (_, i) => ({ i, name: tfTeamName(s, i), spent: 0, extra: 0, players: [], picks: [] }));
  s.sales.forEach((x) => {
    const t = teams[x.team], a = A.byId.get(x.id);
    if (!t || !a) return;
    t.spent += x.price;
    (a.kind === "pick" ? t.picks : t.players).push({ ...a, price: x.price });
  });
  s.moves.forEach((m) => { if (teams[m.from]) teams[m.from].extra -= m.amount; if (teams[m.to]) teams[m.to].extra += m.amount; });
  teams.forEach((t) => {
    t.left = TF.budget + t.extra - t.spent;
    const kickerUsed = Math.min(TF.kickerSpots, t.picks.length);
    t.regularUsed = t.players.length + (t.picks.length - kickerUsed);
    t.open = Math.max(0, TF.regular - t.regularUsed) + (TF.kickerSpots - kickerUsed);
    t.maxBid = t.open ? t.left - (t.open - 1) : 0;
    t.firsts = t.picks.filter((p) => p.round === 1).length;
  });
  return teams;
}

// Live prices: what's left of the room's money spread over what's left to sell.
function tfLive(s, A, teams) {
  const sold = new Set(s.sales.map((x) => x.id));
  const left = A.all.filter((a) => !sold.has(a.id));
  const slots = Math.max(0, A.n - s.sales.length);
  const cash = teams.reduce((t, x) => t + Math.max(0, x.left), 0);
  const top = left.slice(0, slots);
  const planned = top.reduce((t, a) => t + (a.base - 1), 0);
  const spare = cash - slots;
  const factor = s.sales.length && planned > 0 ? Math.max(0, spare) / planned : 1;
  const live = new Map(left.map((a, i) => [a.id, i < slots ? 1 + (a.base - 1) * factor : 1]));
  return { live, factor, cash, slots, sold };
}

function tfMatch(A, text) {
  const q = String(text || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (!q) return null;
  const key = (a) => a.name.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const pick = q.match(/^(?:2027)?([1-4])\.(\d{1,2})(?:pick)?$/);
  if (pick) return A.byId.get(`tf:${pick[1]}.${pick[2].padStart(2, "0")}`) || null;
  return A.all.find((a) => key(a) === q) || A.all.find((a) => key(a).startsWith(q)) || A.all.find((a) => key(a).includes(q)) || null;
}

async function renderAuction() {
  const el = $("#auction");
  if (!el) return;
  if (!tfData) {
    el.innerHTML = `<p class="muted">Loading values…</p>`;
    try { tfData = await (tfLoading ||= getJSON(`data/${TF.source}.json`)); }
    catch (e) { el.innerHTML = `<p class="error">Couldn't load player values (${esc(e.message)}).</p>`; tfLoading = null; return; }
  }
  await tfSyncMembers();
  const s = tfLoad();
  const fromSleeper = (i) => !!tfLeague.names[i];
  tfLeague.names.forEach((n, i) => { if (n) s.names[i] = n; });
  if (s.mine == null && tfLeague.me != null) s.mine = tfLeague.me;
  const joined = tfLeague.names.filter(Boolean).length;
  const A = tfAssets(tfData);
  const teams = tfTeams(s, A);
  const L = tfLive(s, A, teams);
  const mine = s.mine != null ? teams[s.mine] : null;
  const hot = Math.round((L.factor - 1) * 100);
  const teamOpts = (sel) => teams.map((t) => `<option value="${t.i}" ${t.i === sel ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  const posChips = ["ALL", "QB", "RB", "WR", "TE", "PICK"].map((p) => `<button class="chip ${tfView.pos === p ? "active" : ""}" data-pos="${p}">${p === "ALL" ? "All" : p === "PICK" ? "Picks" : p}</button>`).join("");
  const q = tfView.q.toLowerCase();
  const rows = A.all.filter((a) => (tfView.sold || !L.sold.has(a.id)) && (tfView.pos === "ALL" || a.pos === tfView.pos) && (!q || a.name.toLowerCase().includes(q))).slice(0, 400);
  const saleOf = new Map(s.sales.map((x, k) => [x.id, { ...x, k }]));
  const row = (a) => {
    const sold = saleOf.get(a.id), live = L.live.get(a.id);
    const afford = mine && !sold && live != null ? (live <= mine.maxBid ? "" : ` class="down"`) : "";
    return `<tr class="${sold ? "muted" : ""}"><td class="num">${a.rank}</td><td class="name">${esc(a.name)}${a.note ? ` <span class="muted">(${esc(a.note)})</span>` : ""}</td>
      <td><span class="pos pos-${a.pos}">${a.pos}</span></td><td class="muted">${esc(a.team)}</td><td class="num muted">${a.age ? Number(a.age).toFixed(0) : ""}</td>
      <td class="num">${fmt(a.value)}</td><td class="num">${tfMoney(a.base)}</td>
      <td class="num strong"${afford}>${sold ? `sold ${tfMoney(sold.price)}` : tfMoney(live)}</td>
      <td class="muted">${sold ? esc(tfTeamName(s, sold.team)) : ""}</td></tr>`;
  };
  const teamRow = (t) => `<tr class="${mine && t.i === mine.i ? "mine-row" : ""}">
      <td>${fromSleeper(t.i) ? `<b title="From Sleeper">${esc(t.name)}</b>` : `<input class="tf-name" data-i="${t.i}" value="${esc(s.names[t.i] || "")}" placeholder="Open spot ${t.i + 1}" style="width:130px" />`}</td>
      <td class="num strong">${tfMoney(t.left)}</td><td class="num">${t.open}</td><td class="num">${tfMoney(Math.max(0, t.maxBid))}</td>
      <td class="num">${t.players.length}</td><td class="num">${t.picks.length}</td>
      <td class="num ${t.firsts > TF.firstCap ? "down" : ""}">${t.firsts}${t.firsts > TF.firstCap ? " ⚠" : ""}</td></tr>`;
  const log = s.sales.map((x, k) => ({ ...x, k })).reverse().slice(0, 60).map((x) => {
    const a = A.byId.get(x.id); if (!a) return "";
    const d = x.price - a.base;
    return `<li><span><b>${esc(a.name)}</b> <span class="muted">${esc(tfTeamName(s, x.team))}</span></span>
      <span>${tfMoney(x.price)} <span class="${Math.abs(d) < 1 ? "muted" : d > 0 ? "down" : "up"}" title="Against the planned price of ${tfMoney(a.base)}">${d >= 0 ? "+" : "−"}${tfMoney(Math.abs(d))}</span>
      <button class="chip tf-undo" data-k="${x.k}" title="Remove this sale">×</button></span></li>`;
  }).join("");
  const moves = s.moves.map((m, k) => `<li><span>${esc(tfTeamName(s, m.from))} → ${esc(tfTeamName(s, m.to))}</span><span>${tfMoney(m.amount)} <button class="chip tf-unmove" data-k="${k}">×</button></span></li>`).join("");

  el.innerHTML = `
    <div class="lab-head"><div><p class="kicker">${TF.name} · 2027 startup</p><h2>Slow auction board</h2></div>
      <a class="chip" href="${TF.guide}" target="_blank" rel="noopener">Full auction guide ↗</a></div>
    <div class="pills"><span class="pill green">$${TF.budget} budget</span><span class="pill blue">3 on the block</span><span class="pill">24h clock</span>
      <span class="pill">${TF.regular} + ${TF.kickerSpots} kicker spots</span><span class="pill orange">${TF.picks} pick kickers (1.01-4.14)</span><span class="pill">Max ${TF.firstCap} firsts</span></div>
    <p class="muted">League Tycoon has no public data feed, so this board can't sync on its own. Log each sale below (or paste a batch) and every team's money, max bid and the live prices update. The log saves in this browser; use Copy log to share it or move it to another device.</p>

    <div class="stats">
      <div><label>Sold</label><b>${s.sales.length} / ${A.n}</b></div>
      <div><label>Money left</label><b>${tfMoney(L.cash)}</b></div>
      <div><label>Unsold prices vs plan</label><b class="${hot > 2 ? "down" : hot < -2 ? "up" : ""}">${s.sales.length ? (hot > 0 ? `${hot}% over` : hot < 0 ? `${-hot}% under` : "on plan") : "not started"}</b></div>
      ${mine ? `<div><label>Your max bid</label><b>${tfMoney(Math.max(0, mine.maxBid))}</b></div>` : ""}
    </div>

    <h3>Log a sale</h3>
    <div class="toolbar">
      <input id="tf-asset" list="tf-asset-list" placeholder="Player or pick (e.g. 1.03)" style="min-width:220px" />
      <datalist id="tf-asset-list">${A.all.filter((a) => !L.sold.has(a.id)).slice(0, 600).map((a) => `<option value="${esc(a.name)}">${tfMoney(L.live.get(a.id) ?? a.base)}</option>`).join("")}</datalist>
      <select id="tf-team" aria-label="Winning team">${teamOpts(s.lastTeam ?? 0)}</select>
      <input id="tf-price" type="number" min="1" inputmode="numeric" placeholder="$" style="width:80px" />
      <button id="tf-add" class="chip active">Add sale</button>
      <span id="tf-msg" class="muted">${esc(tfView.msg)}</span>
    </div>
    <details${tfView.pasteMsg ? " open" : ""}><summary>Paste several sales</summary>
      <p class="muted">One per line: player or pick, team, price. Example: <code>Jahmyr Gibbs, Team 3, 104</code> or <code>1.01, Derek, 92</code>. Team names must match the names below.</p>
      <textarea id="tf-paste" rows="5" style="width:100%"></textarea>
      <div class="toolbar"><button id="tf-paste-go" class="chip">Add these</button><span id="tf-paste-msg" class="muted">${esc(tfView.pasteMsg)}</span></div>
    </details>
    <details><summary>Auction dollars traded</summary>
      <div class="toolbar"><select id="tf-from">${teamOpts(0)}</select> sends <input id="tf-amt" type="number" min="1" style="width:70px" placeholder="$" /> to <select id="tf-to">${teamOpts(1)}</select>
        <button id="tf-move" class="chip">Add</button></div>
      ${moves ? `<ul class="card">${moves}</ul>` : ""}
    </details>

    <h3>Teams <span class="muted">${tfLeague.id ? `(${joined} of ${TF.teams} joined on Sleeper; names update as people join, type a name for open spots)` : "(name them as they appear on League Tycoon)"}</span></h3>
    <div class="toolbar"><label class="muted">Your team <select id="tf-mine"><option value="">None</option>${teamOpts(s.mine)}</select></label></div>
    <div class="table-wrap"><table><thead><tr><th>Team</th><th class="num">$ left</th><th class="num" title="Open roster spots, kicker spots included">Open</th><th class="num" title="Dollars left minus $1 for each other open spot">Max bid</th><th class="num">Players</th><th class="num">Picks</th><th class="num" title="First-round picks; the cap is ${TF.firstCap}">1sts</th></tr></thead>
      <tbody>${teams.map(teamRow).join("")}</tbody></table></div>

    ${log ? `<h3>Latest sales</h3><ul class="card">${log}</ul>` : ""}

    <h3>Price board</h3>
    <div class="toolbar"><div class="chips">${posChips}</div>
      <input id="tf-q" type="search" placeholder="Search" value="${esc(tfView.q)}" />
      <label class="muted"><input id="tf-sold" type="checkbox" ${tfView.sold ? "checked" : ""}/> Show sold</label></div>
    <div class="table-wrap"><table id="tf-board"><thead><tr><th class="num">#</th><th>Asset</th><th>Pos</th><th>NFL</th><th class="num">Age</th><th class="num">Value</th>
      <th class="num" title="Planned price before the auction">Plan $</th><th class="num" title="Planned price rescaled to the money teams have left">Live $</th><th>Winner</th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody></table></div>
    <p class="muted">Value is the engine value for this league's scoring (superflex, TE 1.75 per catch, RB first-down bonus). Each 2027 pick kicker is valued at its slot; 1.01 is Jeremiah Smith.
      Plan $ spreads the league's ${tfMoney(TF.teams * TF.budget)} over the ${A.n} assets that will sell (${TF.teams} × ${TF.regular} players plus ${TF.picks} picks): $1 each, plus a share of the rest by value above the ${A.n + 1}th-best asset (${fmt(A.repl)}).
      Live $ rescales what's left to the money still out there${mine ? `; red means it's over your max bid` : ""}. Use it as a guide to where the room is, not a promise of what a player will go for.</p>
    <div class="toolbar"><button id="tf-copy" class="chip">Copy log</button><button id="tf-import" class="chip">Import log</button><button id="tf-reset" class="chip">Clear log</button><span id="tf-io" class="muted"></span></div>
    <textarea id="tf-io-box" rows="3" style="width:100%" class="hidden" placeholder="Paste a copied log here, then press Import log again"></textarea>`;

  const redraw = () => safely("auction", renderAuction);
  const save = (fn) => { const x = tfLoad(); fn(x); tfSave(x); redraw(); };
  el.querySelectorAll(".tf-name").forEach((inp) => inp.addEventListener("change", () => save((x) => { x.names[Number(inp.dataset.i)] = inp.value.trim(); })));
  $("#tf-mine").onchange = (e) => save((x) => { x.mine = e.target.value === "" ? null : Number(e.target.value); });
  $("#tf-add").onclick = () => {
    const a = tfMatch(A, $("#tf-asset").value), price = Math.round(Number($("#tf-price").value)), team = Number($("#tf-team").value);
    const msg = $("#tf-msg");
    if (!a) { msg.textContent = "Couldn't find that player or pick."; return; }
    if (L.sold.has(a.id)) { msg.textContent = `${a.name} is already logged as sold.`; return; }
    if (!(price >= 1)) { msg.textContent = "Enter the winning price."; return; }
    const t = teams[team];
    tfView.msg = `Logged ${a.name} to ${t.name} for ${tfMoney(price)}.`;
    if (price > t.maxBid) tfView.msg += ` That's over ${t.name}'s max bid (${tfMoney(Math.max(0, t.maxBid))}), so check it.`;
    if (a.kind === "pick" && a.round === 1 && t.firsts >= TF.firstCap) tfView.msg += ` ${t.name} already has ${TF.firstCap} firsts, so the cap voids this one.`;
    save((x) => { x.sales.push({ id: a.id, team, price, at: Date.now() }); x.lastTeam = team; });
  };
  $("#tf-paste-go").onclick = () => {
    const lines = $("#tf-paste").value.split("\n").map((l) => l.trim()).filter(Boolean);
    const byName = new Map(teams.map((t) => [t.name.toLowerCase(), t.i]));
    const bad = [];
    const x0 = tfLoad();
    ((x) => {
      const taken = new Set(x.sales.map((y) => y.id));
      lines.forEach((l) => {
        const parts = l.split(/[,\t]/).map((p) => p.trim());
        const price = Math.round(Number((parts.pop() || "").replace(/[$\s]/g, "")));
        const team = byName.get((parts.pop() || "").toLowerCase());
        const a = tfMatch(A, parts.join(","));
        if (!a || team == null || !(price >= 1) || taken.has(a.id)) { bad.push(l); return; }
        taken.add(a.id); x.sales.push({ id: a.id, team, price, at: Date.now() });
      });
    })(x0);
    tfSave(x0);
    tfView.pasteMsg = `Added ${lines.length - bad.length}.${bad.length ? ` Skipped ${bad.length}: ${bad.slice(0, 3).join(" | ")}${bad.length > 3 ? "…" : ""}` : ""}`;
    redraw();
  };
  $("#tf-move").onclick = () => {
    const amount = Math.round(Number($("#tf-amt").value)), from = Number($("#tf-from").value), to = Number($("#tf-to").value);
    if (amount >= 1 && from !== to) save((x) => { x.moves.push({ from, to, amount }); });
  };
  el.querySelectorAll(".tf-undo").forEach((b) => (b.onclick = () => save((x) => { x.sales.splice(Number(b.dataset.k), 1); })));
  el.querySelectorAll(".tf-unmove").forEach((b) => (b.onclick = () => save((x) => { x.moves.splice(Number(b.dataset.k), 1); })));
  el.querySelectorAll("[data-pos]").forEach((b) => (b.onclick = () => { tfView.pos = b.dataset.pos; redraw(); }));
  $("#tf-q").addEventListener("change", (e) => { tfView.q = e.target.value; redraw(); });
  $("#tf-sold").onchange = (e) => { tfView.sold = e.target.checked; redraw(); };
  $("#tf-copy").onclick = async () => {
    const text = JSON.stringify(tfLoad());
    try { await navigator.clipboard.writeText(text); $("#tf-io").textContent = "Copied. Paste it into Import log on another device."; }
    catch { const box = $("#tf-io-box"); box.classList.remove("hidden"); box.value = text; box.select(); $("#tf-io").textContent = "Copy the text in the box."; }
  };
  $("#tf-import").onclick = () => {
    const box = $("#tf-io-box");
    if (box.classList.contains("hidden") || !box.value.trim()) { box.classList.remove("hidden"); box.value = ""; box.focus(); $("#tf-io").textContent = "Paste a copied log, then press Import log again."; return; }
    try {
      const x = JSON.parse(box.value);
      if (!Array.isArray(x.sales)) throw new Error("no sales list");
      tfSave(Object.assign({ names: [], mine: null, sales: [], moves: [] }, x)); redraw();
    } catch (e) { $("#tf-io").textContent = `That isn't a copied log (${e.message}).`; }
  };
  $("#tf-reset").onclick = (e) => {
    const b = e.target;
    if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Press again to clear every sale"; return; }
    save((x) => { x.sales = []; x.moves = []; });
  };
}

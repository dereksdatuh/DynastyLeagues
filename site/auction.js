// ---------- The Trading Floor: slow auction startup board ----------
// The auction runs on League Tycoon, which has no public data feed, so this board runs
// on what the viewer logs here (one sale at a time or a pasted batch). The log lives in
// this browser only; Copy/Import moves it between devices or people.
//
// Prices (revamped 12-14 from The Boneyard's April 2026 startup auction, 12 teams, $500,
// 372 lots, cross-checked against DynastyProcess values from February and December 2026):
// - Plan $ is what the room is expected to pay. It is built from market value (the sites
//   average), because the Boneyard prices tracked market value almost linearly above
//   replacement (best fit: price ~ (value - replacement)^1.05). Each position gets half of
//   the over/underpay the Boneyard room showed (QB 0.84, RB 1.17, WR 0.95 of fit), with the
//   QB discount trimmed for 14-team superflex scarcity (28 starting QBs needed, not 24). TEs
//   went for 1.64x their (non-TE-premium) market value there because the room priced in the
//   1.75 TE catch; this league has the same TE scoring, so TE market value gets x1.35.
//   2nd-4th round picks get 0.9: they went cheap there and outperformed what was paid.
// - That value curve is blended 65/35 with Boneyard's actual price-by-rank curve, rescaled
//   to this league's $7,000 over 336 lots, so the shape (how fast prices fall off after the
//   stars, how many $1-$3 lots there are) comes from a real room, not only a formula.
// - Fair $ runs the same curve on our engine value for this league's scoring (superflex,
//   TE 1.75 per catch, WR 1, RB 0.5 + 0.5 per first down, 6 pt pass TD) with no market
//   adjustments. Edge = Fair $ - Plan $: positive means the room should let it go cheaper
//   than it is worth here.
// Each 2027 pick kicker (1.01-4.14) is valued at its slot's rookie value (1.01 = Jeremiah
// Smith). Once sales are logged, "Live $" rescales what's left to the money teams still have.

const TF = {
  name: "The Trading Floor",
  teams: 14, budget: 500, regular: 20, kickerSpots: 4, picks: 56, firstCap: 3,
  source: "league-7", // built league with the same scoring and superflex settings
  guide: "https://tradingfloorbylaws.netlify.app/auction.html",
  store: "tf.auction",
};
const TF_SPOTS = TF.regular + TF.kickerSpots;
// Boneyard startup auction, every winning price high to low ("price x count").
const TF_BONEYARD = "126,123,120,118,117x2,113x2,110,106,103x2,100,99x2,98,96,92,86,82,81,80,78,75,72,70x2,68,66,61,58,57,56,53x2,52,51x4,49,48,47x2,46x2,45x4,42x2,40x2,39,38,37,36x2,35x3,34x2,33x2,31x3,30x4,29x3,28,27x2,26x2,25,23,21x2,20,19,18x3,17x4,16x3,15x4,14x3,13x4,11x5,10x5,9x6,8x5,7x11,6x6,5x10,4x16,3x16,2x26,1x158"
  .split(",").flatMap((t) => { const [v, n] = t.split("x"); return Array(Number(n || 1)).fill(Number(v)); });
// Room habits from Boneyard at half strength (QB 0.84 -> 0.92, RB 1.17 -> 1.085, WR 0.95 ->
// 0.975) plus the TE premium; 14-team scarcity is applied on top (tfScarcity).
const TF_CURVE = { power: 1.05, blend: 0.35, pos: { QB: 0.92, RB: 1.085, WR: 0.975, TE: 1.35, PICK: 1 }, latePicks: 0.9 };
// Dynasty Mirage's startup (12 teams, same scoring and starters, drafted Oct-Nov 2026) as a
// second, recent market signal. It was a shotgun start with 2026 still to win, so win-now
// veterans went early: its weight falls with age (30% at 25 and under, 20% at 26-28,
// 10% at 29+). Kickers there were 2027 picks (the Nth kicker = pick N of 48).
const TF_MIRAGE_DRAFT = "1420817566355443712";
const tfAdpWeight = (a) => (a.kind === "pick" ? 0.25 : (a.age || 30) <= 25 ? 0.3 : a.age <= 28 ? 0.2 : 0.1);
// Fair $ blend: current engine value (dynasty, multi-year) and 2027 production over a
// 14-team replacement, mapped by rank onto the value scale.
const TF_FAIR_2027 = 0.3;
let tfMirage = null;
// Price tiers by planned cost.
const TF_TIERS = [[100, "Elite"], [50, "Core"], [20, "Starter"], [5, "Depth"], [0, "Dart"]];
const tfTier = (p) => TF_TIERS.find(([min]) => p >= min)[1];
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
const tfView = { pos: "ALL", q: "", sold: false, sort: "plan", msg: "", pasteMsg: "",
  // Draft planner board filters.
  d: { pos: "ALL", q: "", max: "", age: "", only: "all", sort: "plan", limit: 80 } };

function tfLoad() {
  const blank = () => ({ names: [], mine: null, sales: [], moves: [], targets: [], avoid: [], strategy: "value", budget: null });
  try { return Object.assign(blank(), JSON.parse(localStorageGet(TF.store) || "{}")); }
  catch { return blank(); }
}
function tfSave(s) { localStorageSet(TF.store, JSON.stringify(s)); }
const tfTeamName = (s, i) => (s.names[i] || "").trim() || `Team ${i + 1}`;
const tfPickLabel = (o) => `${Math.ceil(o / TF.teams)}.${String(((o - 1) % TF.teams) + 1).padStart(2, "0")}`;
const tfMoney = (n) => `$${Math.round(n).toLocaleString()}`;

// 2027 points per game. This league's first season is 2027, so every lineup here uses a
// 2027 projection, not this year's line. Per player, in this league's scoring:
// 1. Level: this season and last season by games played, weighted 1 and 0.4 (the
//    engine's backtested season weights; three seasons cut next-year error 3.05 -> 2.88).
// 2. Role: the engine's role multiplier (snap/target/carry share trend; swings mostly fade).
// 3. Age: one year along the position or archetype curve (growth before the peak,
//    decline after, steepest for RBs; rushing QBs on their own fitted curve).
// 4. Regression: a player keeps his position's backtested share of his points over
//    replacement next season. The backtest's share (QB 73%, WR 69%, RB 60%, TE 59%) counts
//    missed games, so it's divided by the backtest's games-played rate (QB 72%, RB 72%,
//    WR 77%, TE 76%) to get the per-game share (RB ~83%, WR ~89%, TE ~77%, QB ~97%);
//    missed games show as availability instead. A level built on more than one season is
//    surer, so the share rises with seasons of evidence (Spearman-Brown).
// 5. Year-2 jump: 2026 rookies take the next step of the rookie ramp (QB +19%, TE +29%,
//    WR +11%, RB +5%), and 2025 rookies the last step.
// 6. News: 20% from what the market (sites average) says, as the points of the players
//    at his position the market prices closest to him. The market moves on news this
//    model can't see (new team, coach, contract, injury recovery).
// Availability (games missed this year and next) is shown, not baked into per-game points.
// 2027 rookies: each pick is the class prospect at that slot by this league's values
// (1.01 = Jeremiah Smith), projected from our research tier as a rank at his position,
// with a first-year ramp.
const TF_AGE_CURVES = { QB: [25, 33, 0.06, 0.08], RB: [22, 26, 0.08, 0.1], WR: [23, 29, 0.08, 0.1], TE: [25, 30, 0.1, 0.1] };
const TF_YEAR2 = { QB: 1.19, RB: 1.05, WR: 1.11, TE: 1.29 }, TF_YEAR3 = { QB: 1.05, RB: 1, WR: 1.04, TE: 1.11 };
const TF_RAMP1 = { QB: 0.6, RB: 0.85, WR: 0.7, TE: 0.5 }, TF_RAMP1_ELITE = { QB: 0.8, RB: 0.95, WR: 0.9, TE: 0.7 };
const TF_TIER_RANK = [null, 0.5, 1, 1.75, 2.5, 3.5];
let tfDevy = null;
function tfOutlook(d) {
  const model = d.model || {}, curves = model.archetype_curves || {}, stab = model.stability || {};
  const repl = model.replacement_ppg || {}, sw = (model.backtest || {}).season_weights || { last: 1, two_ago: 0.4 };
  const curveAt = (pos, age, arch) => {
    const [a, b, g, dd] = curves[arch] || TF_AGE_CURVES[pos] || [24, 28, 0.05, 0.1];
    return age < a ? (1 - g) ** (a - age) : age > b ? Math.max(0, 1 - dd) ** (age - b) : 1;
  };
  const slots = (d.league && d.league.format && d.league.format.starting_slots) || [];
  const nT = (d.teams || []).length || 12, starter = {};
  ["QB", "RB", "WR", "TE"].forEach((pos) => {
    const need = Math.max(1, slots.filter((x) => x === pos).length) * nT;
    const top = d.players.filter((p) => p.pos === pos && p.ppg > 0).map((p) => p.ppg).sort((a, b) => b - a).slice(0, need);
    if (top.length) starter[pos] = top[top.length >> 1];
  });
  const levelOf = (p) => {
    // A 2nd-year player's last season was his rookie year, which says less about him now.
    const g = p.games || {}, parts = [[g.ppg, g.games, sw.last ?? 1], [g.ppg_last, g.games_last, (sw.two_ago ?? 0.4) * (p.exp === 1 ? 0.35 : 1)]]
      .filter(([v, n]) => v != null && n > 0).map(([v, n, w]) => [v, w * Math.min(17, n)]);
    // Recent form (last few games) counts like four extra games: where a player is now, going into 2027.
    if (g.recent != null && g.games >= 4) parts.push([g.recent, (sw.last ?? 1) * 4]);
    const wt = parts.reduce((t, x) => t + x[1], 0);
    return wt ? parts.reduce((t, x) => t + x[0] * x[1], 0) / wt : p.ppg || p.ros_ppg || 0;
  };
  // Market-implied points: median level of the 7 players at the position the market prices closest.
  const est = d.players.filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && ((p.games || {}).games >= 6 || (p.games || {}).games_last >= 6));
  const byPos = {};
  est.forEach((p) => (byPos[p.pos] = byPos[p.pos] || []).push({ m: p.sites_avg || p.value, v: levelOf(p) }));
  const marketPPG = (pos, m) => {
    const peers = (byPos[pos] || []).slice().sort((a, b) => Math.abs(a.m - m) - Math.abs(b.m - m)).slice(0, 7).map((x) => x.v).sort((a, b) => a - b);
    return peers.length ? peers[peers.length >> 1] : null;
  };
  const one = (p) => {
    const sit = p.situation || {}, why = [];
    const lvl = levelOf(p);
    let x = lvl;
    const g = p.games || {};
    why.push(`level ${lvl.toFixed(1)} (${g.games || 0} g 2026${g.games_last ? `, ${g.games_last} g 2025` : ""})`);
    if (sit.role && Math.abs(sit.role - 1) > 0.005) { x *= sit.role; why.push(`role ×${sit.role}`); }
    if (p.age) {
      const f = curveAt(p.pos, p.age + 1, sit.archetype) / (curveAt(p.pos, p.age, sit.archetype) || 1);
      if (Math.abs(f - 1) > 0.005) why.push(`age ${p.age}→${p.age + 1} ×${f.toFixed(2)}`);
      x *= f;
    }
    const av = ((model.backtest || {}).availability || {})[p.pos], r = repl[p.pos] || 0;
    const k1 = Math.min(0.97, (stab[p.pos] ?? 0.7) / ((av && av.mean) || 0.75));
    const nEff = Math.max(1, ((g.games || 0) * (sw.last ?? 1) + (g.games_last || 0) * (sw.two_ago ?? 0.4) * (p.exp === 1 ? 0.35 : 1)) / 17);
    const k = (nEff * k1) / (1 + (nEff - 1) * k1);
    if (x > r) { const y = r + k * (x - r); why.push(`regression ${(y - x).toFixed(1)}`); x = y; }
    if (p.exp === 0 && TF_YEAR2[p.pos]) { x *= TF_YEAR2[p.pos]; why.push(`year-2 jump ×${TF_YEAR2[p.pos]}`); }
    else if (p.exp === 1 && TF_YEAR3[p.pos] > 1) { x *= TF_YEAR3[p.pos]; why.push(`year-3 step ×${TF_YEAR3[p.pos]}`); }
    const mk = marketPPG(p.pos, p.sites_avg || p.value);
    if (mk != null) { const y = 0.8 * x + 0.2 * mk; if (Math.abs(y - x) >= 0.3) why.push(`market ${y > x ? "+" : ""}${(y - x).toFixed(1)}`); x = y; }
    if (sit.availability && sit.availability < 0.97) why.push(`availability ${Math.round(sit.availability * 100)}%`);
    if (p.injury) why.push(`now: ${p.injury}`);
    return { ppg: Math.max(0, x), why: why.join(" · "), avail: sit.availability || 1 };
  };
  // A 2027 rookie: our research tier as a rank at his position among 2027 projections.
  const posList = {};
  const rookie = (r) => {
    const pos = r.pos;
    if (!["QB", "RB", "WR", "TE"].includes(pos)) return null;
    if (!posList[pos]) posList[pos] = d.players.filter((p) => p.pos === pos && (p.games || {}).games > 0).map((p) => one(p).ppg).sort((a, b) => b - a);
    const res = tfDevy && tfDevy.get(String(r.name || "").toLowerCase().replace(/[^a-z]/g, ""));
    const n = TF.teams, list = posList[pos];
    let lvl, src;
    if (res && res.tier) {
      const kk = res.tier === 1 && res.rank <= 2 && pos !== "QB" ? 0.25 : TF_TIER_RANK[res.tier] || 3.5;
      lvl = list[Math.min(list.length - 1, Math.max(0, Math.round(kk * n) - 1))] || 0; src = `research tier ${res.tier}`;
    } else {
      lvl = marketPPG(pos, r.value) || 0; src = "value peers";
    }
    const ramp = (res && res.tier === 1 ? TF_RAMP1_ELITE : TF_RAMP1)[pos];
    return { lpos: pos, ppg: lvl * ramp, why: `2027 rookie ${r.name} (${pos}): ${src}, settles ~${lvl.toFixed(1)}, year-1 ramp ×${ramp}` };
  };
  return { one, rookie };
}

// Every asset on the board with its value and planned price.
// 14-team starters by 2027 points: QB 1 + SF (28), RB 2, WR 3, TE 1, then 3 flex from the
// best remaining RB/WR/TE. Replacement = the best player left out at each position.
// Ranked by weekly points: per-game points times the share of weeks he actually played
// the last two seasons, so a backup with a few good spot starts isn't mistaken for a
// starter. That's what makes the 29th QB (the first not starting here) a real drop-off.
function tfStarters(players, teams) {
  const by = {}, wk = (a) => a.ppg * (a.share ?? 1);
  ["QB", "RB", "WR", "TE"].forEach((p) => (by[p] = players.filter((a) => a.pos === p).sort((x, y) => wk(y) - wk(x))));
  const take = { QB: 2 * teams, RB: 2 * teams, WR: 3 * teams, TE: teams };
  const flex = [...by.RB.slice(take.RB), ...by.WR.slice(take.WR), ...by.TE.slice(take.TE)].sort((x, y) => wk(y) - wk(x)).slice(0, 3 * teams);
  flex.forEach((a) => (take[a.pos] += 1));
  const repl = {};
  Object.keys(by).forEach((p) => { const r = by[p][take[p]] || by[p][by[p].length - 1]; repl[p] = r ? wk(r) : 0; });
  return { repl, take };
}
function tfAssets(d, mirage) {
  const out = tfOutlook(d);
  // Retired players (data/injury_overrides.json next_season) aren't for sale.
  const players = d.players.filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && p.value > 0 && p.next_season !== "retired")
    .map((p) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team || "", age: p.age, value: p.value, market: p.sites_avg || p.value, ...(({ ppg, why, avail }) => ({ ppg, why, avail }))(out.one(p)), ppg26: (p.games || {}).ppg ?? p.ppg ?? 0,
      share: Math.min(1, (((p.games || {}).games || 0) + 0.5 * ((p.games || {}).games_last || 0)) / (Math.max(1, (Number(d.week) || 14) - 1) + 8.5)), kind: "player" }));
  // 2027 picks: stretch the source league's linear slot curve over 56 slots.
  const rd = d.rookie_draft || {};
  const board = (rd.board || []).filter((b) => b.round <= 4).sort((a, b) => a.overall - b.overall);
  const sv = board.map((b) => b.slot_value || b.pick_value || 0);
  const locked = (rd.class || []).find((c) => c.lock_overall === 1);
  // The prospect each slot should land: the class by this league's value, 1.01 locked.
  const cls = (rd.class || []).filter((c) => c !== locked).sort((a, b) => b.value - a.value);
  if (locked) cls.unshift(locked);
  const slotValue = (o) => {
    if (!sv.length) return 0;
    const x = 1 + ((o - 1) * (sv.length - 1)) / (TF.picks - 1), i = Math.floor(x) - 1, f = x - Math.floor(x);
    return sv[i] * (1 - f) + sv[Math.min(i + 1, sv.length - 1)] * f;
  };
  const picks = Array.from({ length: TF.picks }, (_, k) => {
    const o = k + 1, label = tfPickLabel(o);
    const v = o === 1 && locked ? Math.max(locked.value, slotValue(1)) : slotValue(o);
    return { id: `tf:${label}`, name: `2027 ${label} pick`, pos: "PICK", team: "", age: null, value: Math.round(v), kind: "pick", round: Math.ceil(o / TF.teams), overall: o,
      note: cls[o - 1] ? (o === 1 && locked ? cls[0].name : `likely ${cls[o - 1].name}`) : "", ...((cls[o - 1] && out.rookie(cls[o - 1])) || {}) };
  });
  const all = players.concat(picks);
  const n = TF.teams * TF.regular + TF.picks;
  const pool = TF.teams * TF.budget - n;
  // Boneyard's price-by-rank curve stretched to n lots and rescaled to this league's money.
  const B = TF_BONEYARD, bc = Array.from({ length: n }, (_, i) => {
    const x = (i * (B.length - 1)) / (n - 1), j = Math.floor(x), f = x - j;
    return B[j] * (1 - f) + B[Math.min(j + 1, B.length - 1)] * f;
  });
  const bOver = bc.reduce((t, v) => t + v - 1, 0) || 1;
  const rankCurve = bc.map((v) => 1 + ((v - 1) * pool) / bOver);
  // $1 each, plus a share of the rest by (score above the (n+1)th-best)^power, then blended
  // with the rank curve by where the asset ranks on that score.
  const price = (key, out) => {
    const s = all.slice().sort((a, b) => b[key] - a[key]);
    const repl = s[n] ? s[n][key] : 0;
    const w = s.map((a, i) => (i < n ? Math.max(0, a[key] - repl) ** TF_CURVE.power : 0));
    const tot = w.reduce((t, x) => t + x, 0) || 1;
    s.forEach((a, i) => { a[out] = i < n ? (1 - TF_CURVE.blend) * (1 + (pool * w[i]) / tot) + TF_CURVE.blend * rankCurve[i] : 1; });
    return repl;
  };
  // 14-team scarcity: how much more a starter is worth over replacement with 14 teams than
  // with 12 (the sites price 12-team superflex), per position, normalized; half goes to
  // what the room pays (Plan $), all of it to Fair $ through the 2027 production value.
  const pl = players.filter((a) => a.ppg > 0);
  const S14 = tfStarters(pl, TF.teams), S12 = tfStarters(pl, 12), scar = {};
  ["QB", "RB", "WR", "TE"].forEach((p) => {
    const top = pl.filter((a) => a.pos === p).sort((x, y) => y.ppg - x.ppg).slice(0, S12.take[p]);
    const v14 = top.reduce((t, a) => t + Math.max(0, a.ppg - S14.repl[p]), 0), v12 = top.reduce((t, a) => t + Math.max(0, a.ppg - S12.repl[p]), 0);
    scar[p] = v12 > 0 ? v14 / v12 : 1;
  });
  const mean = ["QB", "RB", "WR", "TE"].reduce((t, p) => t + scar[p], 0) / 4;
  Object.keys(scar).forEach((p) => (scar[p] /= mean));
  // 2027 production value: points over the 14-team replacement for a season, ranked and
  // mapped onto the engine's value scale so it can be blended with value.
  const vals = players.map((a) => a.value).sort((x, y) => y - x);
  const prod = players.map((a) => ({ a, v: Math.max(0, (a.ppg - (S14.repl[a.pos] || 0))) })).sort((x, y) => y.v - x.v);
  prod.forEach((x, i) => { x.a.prodValue = x.v > 0 ? vals[i] || 0 : 0; x.a.vor27 = x.v; });
  players.forEach((a) => { a.fairScore = (1 - TF_FAIR_2027) * a.value + TF_FAIR_2027 * a.prodValue; });
  picks.forEach((a) => { a.fairScore = a.value; });
  // Mirage ADP: a pick number there means "the Nth best asset" in that room; read it as the
  // market value of the Nth asset here today.
  const mk = all.map((a) => a.market || a.value).sort((x, y) => y - x);
  if (mirage) {
    all.forEach((a) => {
      const no = a.kind === "pick" ? mirage.picks[Math.round(((a.overall - 1) * (mirage.picks.length - 1)) / (TF.picks - 1))] : mirage.players.get(String(a.id));
      if (!no) return;
      a.adp = no; a.adpValue = mk[Math.min(mk.length - 1, no - 1)];
    });
  }
  all.forEach((a) => {
    const base = a.kind === "pick" ? a.value : a.market || a.value;
    const blended = a.adpValue ? (1 - tfAdpWeight(a)) * base + tfAdpWeight(a) * a.adpValue : base;
    const m = a.kind === "pick" ? blended * (a.round > 1 ? TF_CURVE.latePicks : 1) : blended * (TF_CURVE.pos[a.pos] || 1) * Math.sqrt(scar[a.pos] || 1);
    a.score = m;
  });
  price("score", "base");
  const repl = price("fairScore", "fair");
  all.sort((a, b) => b.base - a.base || b.value - a.value);
  all.forEach((a, i) => { a.rank = i + 1; a.edge = a.fair - a.base; a.tier = tfTier(a.base); });
  return { all, byId: new Map(all.map((a) => [a.id, a])), repl, n, scar, repl27: S14.repl, take27: S14.take };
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

// Live prices: the room teaches the board. Every logged sale is a ratio of price to plan.
// Ratios are pooled by position and by price tier (Elite, Core, Starter, Depth, Dart), each
// shrunk toward "on plan" until it has a few sales behind it (weight n / (n + 6)), so one
// wild bid can't swing a whole position. Unsold lots are repriced by their position and
// tier habits, then all of them are scaled so they add up to the money teams have left.
function tfLive(s, A, teams) {
  const sold = new Set(s.sales.map((x) => x.id));
  const left = A.all.filter((a) => !sold.has(a.id));
  const slots = Math.max(0, A.n - s.sales.length);
  const cash = teams.reduce((t, x) => t + Math.max(0, x.left), 0);
  const pool = {};
  s.sales.forEach((x) => {
    const a = A.byId.get(x.id); if (!a || a.base < 3) return; // $1-$2 lots say little about the room
    const r = Math.log(Math.max(0.2, x.price / a.base));
    [`pos:${a.pos}`, `tier:${a.tier}`, "all"].forEach((k) => { const b = (pool[k] ||= { n: 0, sum: 0, paid: 0, plan: 0 }); b.n += 1; b.sum += r; b.paid += x.price; b.plan += a.base; });
  });
  const habit = (k) => { const b = pool[k]; return b ? Math.exp((b.sum / b.n) * (b.n / (b.n + 6))) : 1; };
  const overall = habit("all");
  const adj = (a) => (habit(`pos:${a.pos}`) * habit(`tier:${a.tier}`)) / overall; // position and tier habits beyond the room's overall mood
  const top = left.slice(0, slots);
  const planned = top.reduce((t, a) => t + (a.base - 1) * adj(a), 0);
  const spare = cash - slots;
  const factor = s.sales.length && planned > 0 ? Math.max(0, spare) / planned : 1;
  const live = new Map(left.map((a, i) => [a.id, i < slots ? 1 + (a.base - 1) * adj(a) * factor : 1]));
  const raw = factor * (planned / Math.max(1, top.reduce((t, a) => t + (a.base - 1), 0)));
  return { live, factor: s.sales.length ? raw : 1, cash, slots, sold, pool, habit };
}

function tfMatch(A, text) {
  const q = String(text || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (!q) return null;
  const key = (a) => a.name.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const pick = q.match(/^(?:2027)?([1-4])\.(\d{1,2})(?:pick)?$/);
  if (pick) return A.byId.get(`tf:${pick[1]}.${pick[2].padStart(2, "0")}`) || null;
  return A.all.find((a) => key(a) === q) || A.all.find((a) => key(a).startsWith(q)) || A.all.find((a) => key(a).includes(q)) || null;
}


// How the room is bidding: position and tier habits, and each team's style.
function tfRoomRead(s, A, teams, L) {
  const pct = (h) => { const v = Math.round((h - 1) * 100); return v === 0 ? "on plan" : `${v > 0 ? "+" : ""}${v}%`; };
  const cls = (h) => (h > 1.04 ? "down" : h < 0.96 ? "up" : "muted");
  const sc = ["QB", "RB", "WR", "TE"].map((p) => `${p} ×${A.scar[p].toFixed(2)}`).join(" · ");
  const scarLine = `<p class="muted">14-team scarcity (starter points over replacement here vs a 12-team league, half of it in Plan $): ${sc}. In 2027 the ${A.take27.QB + 1}th QB, the first one not starting, projects ${A.repl27.QB.toFixed(1)} a game, so every starting QB here is worth more than the 12-team sites say.</p>`;
  if (!s.sales.length) return `<h3>Room read</h3>${scarLine}<p class="muted">Once sales are logged this shows how the room is bidding by position, tier and team, and the live prices follow it.</p>`;
  const chip = (k, label) => { const b = L.pool[k]; if (!b) return ""; const h = L.habit(k); return `<div><label>${label} (${b.n})</label><b class="${cls(h)}">${pct(h)}</b></div>`; };
  const pos = ["QB", "RB", "WR", "TE", "PICK"].map((p) => chip(`pos:${p}`, p)).join("");
  const tiers = TF_TIERS.map(([, t]) => chip(`tier:${t}`, t)).join("");
  const style = teams.map((t) => {
    const won = t.players.concat(t.picks), plan = won.reduce((x, a) => x + a.base, 0), paid = won.reduce((x, a) => x + a.price, 0);
    const qbs = t.players.filter((a) => a.pos === "QB").length, young = won.filter((a) => a.kind === "pick" || (a.age || 99) <= 25).length;
    const tag = !won.length ? "hasn't bought" : paid > plan * 1.12 ? "aggressive" : paid < plan * 0.9 ? "bargain hunter" : "on plan";
    const lean = !won.length ? "" : young / won.length >= 0.6 ? "youth" : young / won.length <= 0.3 ? "win now" : "mixed";
    return `<li><span><b>${esc(t.name)}</b> <span class="muted">${tag}${lean ? ` · ${lean}` : ""}${won.length ? ` · ${qbs} QB` : ""}</span></span><span>${won.length ? `${tfMoney(paid)} on ${tfMoney(plan)} plan · ` : ""}${tfMoney(t.left)} left · max ${tfMoney(Math.max(0, t.maxBid))}</span></li>`;
  }).join("");
  const qbNeed = teams.filter((t) => t.players.filter((a) => a.pos === "QB").length < 2).length;
  const qbLeft = A.all.filter((a) => a.pos === "QB" && !L.sold.has(a.id) && a.base >= 10).length;
  return `<h3>Room read</h3>
    <p class="muted">${s.sales.length} sales logged. Percentages are price against plan, after shrinking small samples. The live prices below already follow them.</p>
    <div class="stats">${pos}</div><div class="stats" style="margin-top:8px">${tiers}</div>
    <p class="${qbNeed > qbLeft ? "down" : "muted"}">${qbNeed} teams still need a 2nd starting QB and ${qbLeft} QBs worth $10+ are left.${qbNeed > qbLeft ? " QB prices should climb from here." : ""}</p>
    ${scarLine}
    <details><summary>Each team's style</summary><ul class="card">${style}</ul></details>`;
}

// ---------- Planner: targets, budget and lineups that adapt to the sales log ----------
// Your roster = what your team has won in the log + your targets (each at your max bid).
// The lineup builder fills TF's 11 starters (QB, 2 RB, 3 WR, TE, 3 FLEX, SF) by points
// per game in this league's scoring. "Complete my build" spends what's left on the open
// starter slots with a strategy, at live prices, then the 4 pick kicker spots and bench,
// keeping $1 for every other open spot and the 3-first cap. Every sale logged reprices it.
const TF_SLOTS = [["QB", ["QB"]], ["RB", ["RB"]], ["RB", ["RB"]], ["WR", ["WR"]], ["WR", ["WR"]], ["WR", ["WR"]], ["TE", ["TE"]],
  ["FLEX", ["RB", "WR", "TE"]], ["FLEX", ["RB", "WR", "TE"]], ["FLEX", ["RB", "WR", "TE"]], ["SF", ["QB", "RB", "WR", "TE"]]];
// Share of starter money per slot, from where Boneyard's money went (QB-heavy for superflex).
const TF_SLOT_W = { QB: 0.16, SF: 0.15, RB: 0.1, WR: 0.095, TE: 0.08, FLEX: 0.06 };
const TF_STRATS = {
  value: { label: "Best value", note: "Most fair value per dollar: lean into the Edge column.", score: (a, p) => a.fair - p + 0.25 * a.fair },
  win: { label: "Win now", note: "Points per game first, value second. Ages don't matter.", score: (a, p) => 4 * (a.ppg || 0) + 0.35 * a.fair - 0.35 * p },
  young: { label: "Young core", note: "Ages 25 and under plus picks, bought on fair value.", ok: (a) => a.kind === "pick" || (a.age || 99) <= 25, score: (a, p) => a.fair - 0.6 * p + 0.3 * a.fair },
  stars: { label: "Stars and scrubs", note: "Two elite lots up front, then $1-$10 starters.", stars: 2, score: (a, p) => a.fair - 0.5 * p },
  balanced: { label: "Balanced", note: "No lot over $80, priced half on market and half on our values, with players 30+ marked down.", cap: 80,
    score: (a, p) => ((a.fair + a.base) / 2) * (a.kind === "player" && (a.age || 0) >= 30 ? Math.max(0.4, 1 - 0.15 * ((a.age || 0) - 29)) : 1) - 0.8 * p },
};
function tfBestLineup(assets) {
  const left = assets.filter((a) => a.kind === "player" || a.lpos).map((a) => (a.lpos ? { ...a, pos: a.lpos } : a)).slice().sort((a, b) => (b.ppg || 0) - (a.ppg || 0) || b.fair - a.fair);
  const used = new Set();
  const order = [0, 1, 2, 3, 4, 5, 6, 10, 7, 8, 9]; // fill the one-position slots, then SF, then flex
  const slots = TF_SLOTS.map(([label]) => ({ label, a: null }));
  for (const i of order) {
    const a = left.find((x) => !used.has(x.id) && TF_SLOTS[i][1].includes(x.pos) && (i !== 10 || x.pos === "QB" || !left.some((q) => q.pos === "QB" && !used.has(q.id))));
    if (a) { used.add(a.id); slots[i].a = a; }
  }
  const bench = assets.filter((a) => !used.has(a.id));
  return { slots, bench, pts: slots.reduce((t, x) => t + (x.a?.ppg || 0), 0) };
}
// Roster spots the way the bylaws count them (7.17, 7.27): 20 regular spots for anyone,
// plus 4 spots that only pick kickers can use. A 5th pick kicker or later takes a regular spot.
function tfSpotUse(assets) {
  const picks = assets.filter((a) => a.kind === "pick").length, players = assets.length - picks;
  const kicker = Math.min(TF.kickerSpots, picks), regular = players + picks - kicker;
  return { players, picks, kicker, regular, regOpen: TF.regular - regular, kickOpen: TF.kickerSpots - kicker,
    open: Math.max(0, TF.regular - regular) + TF.kickerSpots - kicker, over: Math.max(0, regular - TF.regular) };
}
function tfComplete(base, cash, open, firsts, pool, priceOf, key) {
  const st = TF_STRATS[key] || TF_STRATS.value;
  const roster = base.slice(), bought = [];
  // Open spots come from the roster itself, so a plan never goes past 20 players + 4 pick kickers.
  const u0 = tfSpotUse(roster);
  let money = cash, regLeft = Math.max(0, u0.regOpen), kickLeft = u0.kickOpen, spots = regLeft + kickLeft, nFirsts = firsts;
  const fits = (a) => (a.kind === "pick" ? regLeft + kickLeft > 0 : regLeft > 0);
  const ok = (a) => fits(a) && (!st.ok || st.ok(a)) && (a.kind !== "pick" || a.round > 1 || nFirsts < TF.firstCap);
  const take = (a) => {
    const p = priceOf(a); roster.push(a); bought.push(a); money -= p; if (a.kind === "pick" && a.round === 1) nFirsts += 1; used.add(a.id);
    if (a.kind === "pick" && kickLeft > 0) kickLeft -= 1; else regLeft -= 1;
    spots = regLeft + kickLeft;
  };
  const used = new Set(roster.map((a) => a.id));
  const pickNeed = kickLeft;
  // Starter slots still empty after what you already have.
  const empty = tfBestLineup(roster).slots.map((x, i) => (x.a ? null : i)).filter((i) => i != null);
  const reserve = () => Math.max(0, spots - 1); // $1 for every other open spot
  let wsum = empty.reduce((t, i) => t + TF_SLOT_W[TF_SLOTS[i][0]], 0) || 1;
  const benchShare = 0.1;
  let pot = Math.max(0, money - (spots - empty.length)) * (1 - benchShare);
  let starsLeft = Math.max(0, (st.stars || 0) - roster.filter((a) => a.kind === "player" && a.base >= 100).length);
  // Biggest slots first, so leftover money rolls down to the cheaper ones.
  empty.sort((x, y) => TF_SLOT_W[TF_SLOTS[y][0]] - TF_SLOT_W[TF_SLOTS[x][0]]).forEach((i) => {
    const w = TF_SLOT_W[TF_SLOTS[i][0]];
    let share = Math.max(1, (Math.max(0, pot) * w) / wsum);
    if (starsLeft > 0) share = Math.max(share, Math.min(money - reserve(), 150));
    else if (st.stars) share = Math.min(share, 10);
    if (st.cap) share = Math.min(share, st.cap);
    const cap = Math.max(1, Math.min(money - reserve(), share * 1.15 + 1));
    const can = TF_SLOTS[i][0] === "SF" ? ["QB"] : TF_SLOTS[i][1]; // superflex: buy a QB for it
    const c = pool.filter((a) => !used.has(a.id) && a.kind === "player" && can.includes(a.pos) && ok(a) && priceOf(a) <= cap)
      .sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    wsum -= w;
    if (c) { pot -= priceOf(c); take(c); if (starsLeft > 0) starsLeft -= 1; } else { pot -= 0; }
  });
  // Pick kicker spots, then bench, with what's left.
  for (let k = 0; k < pickNeed && spots > 0; k++) {
    const cap = Math.max(1, Math.min(money - reserve(), (money - reserve()) * 0.35));
    const c = pool.filter((a) => !used.has(a.id) && a.kind === "pick" && ok(a) && priceOf(a) <= cap).sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    if (c) take(c); else break;
  }
  // A third QB for byes and injuries: 28 of 32 NFL starters are rostered as starters here.
  if (spots > 0 && roster.filter((a) => a.pos === "QB").length < 3) {
    const cap = Math.min(money - reserve(), Math.max(1, (money - reserve()) * 0.4));
    const c = pool.filter((a) => !used.has(a.id) && a.pos === "QB" && ok(a) && priceOf(a) <= cap).sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    if (c) take(c);
  }
  while (spots > 0) {
    const cap = money - reserve();
    if (cap < 2) break;
    const c = pool.filter((a) => !used.has(a.id) && ok(a) && priceOf(a) >= 2 && priceOf(a) <= Math.min(cap, Math.max(2, cap * 0.5)))
      .sort((a, b) => (b.fair - priceOf(b)) - (a.fair - priceOf(a)))[0];
    if (!c) break;
    take(c);
  }
  const darts = Math.max(0, spots);
  money -= darts;
  return { roster, bought, darts, left: money, lineup: tfBestLineup(roster) };
}

function tfPlanner(s, A, teams, L) {
  const me = s.mine != null ? teams[s.mine] : null;
  const priceLive = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const won = me ? me.players.concat(me.picks).map((a) => ({ ...a, paid: a.price })) : [];
  const targets = (s.targets || []).filter((t) => t.tier !== "backup").map((t) => ({ t, a: A.byId.get(t.id) })).filter((x) => x.a && !L.sold.has(x.a.id));
  const tgtCost = targets.reduce((t, x) => t + (x.t.max || priceLive(x.a)), 0);
  const cash = me ? me.left : TF.budget;
  const base = won.concat(targets.map((x) => ({ ...x.a, paid: x.t.max || priceLive(x.a), target: true })));
  const U = tfSpotUse(base), open = U.open;
  const free = cash - tgtCost - open;
  const firsts = base.filter((a) => a.kind === "pick" && a.round === 1).length;
  const avoid = new Set(s.avoid || []);
  const pool = A.all.filter((a) => !L.sold.has(a.id) && !avoid.has(a.id) && !base.some((b) => b.id === a.id));
  const plans = Object.keys(TF_STRATS).map((k) => ({ k, ...tfComplete(base, cash - tgtCost, open, firsts, pool, priceLive, k) }));
  const sel = plans.find((p) => p.k === s.strategy) || plans[0];
  // Two contrasting finishes beside yours: young core and win now (or value when you picked one of those).
  const others = ["young", "win", "value"].filter((k) => k !== sel.k).slice(0, 2).map((k) => plans.find((p) => p.k === k));
  const cost = (p) => p.bought.reduce((t, a) => t + priceLive(a), 0) + p.darts;
  const fairOf = (p) => p.roster.reduce((t, a) => t + a.fair, 0) + p.darts;
  const tag = (a) => (a.paid != null && !a.target ? `<span class="muted">won ${tfMoney(a.paid)}</span>` : a.target ? `<span class="muted">target ≤${tfMoney(a.paid)}</span>` : `<span class="muted">~${tfMoney(priceLive(a))}</span>`);
  const lineupHtml = (p, title, sub) => {
    const lu = p.lineup;
    const st = lu.slots.map((x) => `<li class="starter"><span><span class="pos pos-${x.a ? x.a.pos : ""}">${x.label}</span> ${x.a ? esc(x.a.name) : `<span class="muted">empty</span>`}</span><span title="${esc(x.a?.why || "")}">${x.a ? `${x.a.ppg26 ? `<span class="muted">${x.a.ppg26.toFixed(1)}→</span>` : ""}${(x.a.ppg || 0).toFixed(1)} · ${tag(x.a)}` : ""}</span></li>`).join("");
    const bn = lu.bench.filter((a) => !lu.slots.some((x) => x.a && x.a.id === a.id)).map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : "BN"}</span> ${esc(a.name)}</span><span title="${esc(a.why || "")}">${a.ppg ? `${(a.ppg || 0).toFixed(1)} · ` : ""}${tag(a)}</span></li>`).join("");
    const c = cost(p) + tgtCost, f = fairOf(p);
    return `<div class="card"><h4 style="margin:0 0 2px">${title}</h4><p class="muted" style="margin:0 0 6px">${sub}</p>
      <ul>${st}</ul><p class="muted" style="margin:6px 0 2px">Bench and picks</p><ul>${bn}${p.darts ? `<li><span class="muted">${p.darts} more at $1</span><span>${tfMoney(p.darts)}</span></li>` : ""}</ul>
      <ul><li><span><b>${lu.pts.toFixed(1)} pts/wk</b> 2027 starters</span><span>spend ${tfMoney(c)} · fair ${tfMoney(f)} <span class="${f >= c ? "up" : "down"}">${f >= c ? "+" : "−"}${tfMoney(Math.abs(f - c))}</span></span></li>
      <li><span class="muted">Left over</span><span>${tfMoney(Math.max(0, p.left))}</span></li></ul></div>`;
  };
  const tRows = targets.map(({ t, a }) => {
    const lp = priceLive(a), mx = t.max || lp;
    return `<li><span><span class="pos pos-${a.pos}">${a.pos}</span> <b>${esc(a.name)}</b> <span class="muted">plan ${tfMoney(a.base)} · live ${tfMoney(lp)} · fair ${tfMoney(a.fair)}</span></span>
      <span><input class="tf-tmax" data-id="${esc(a.id)}" type="number" min="1" value="${mx}" style="width:70px" aria-label="Max bid for ${esc(a.name)}" />
      <span class="${mx > lp * 1.1 ? "down" : mx < lp * 0.9 ? "muted" : "up"}" title="Your max against the live price">${mx >= lp ? "+" : "−"}${tfMoney(Math.abs(mx - lp))}</span>
      <button class="chip tf-tdel" data-id="${esc(a.id)}" title="Remove target">×</button></span></li>`;
  }).join("");
  const gone = (s.targets || []).filter((t) => L.sold.has(t.id)).map((t) => A.byId.get(t.id)).filter(Boolean);
  const stratChips = Object.entries(TF_STRATS).map(([k, v]) => `<button class="chip ${sel.k === k ? "active" : ""}" data-strat="${k}">${v.label}</button>`).join("");
  const sugg = sel.bought.filter((a) => a.kind === "player").slice(0, 8).map((a) => `<button class="chip tf-tadd" data-id="${esc(a.id)}" title="Add as a target">+ ${esc(a.name)} ~${tfMoney(priceLive(a))}</button>`).join("");
  return `
    <h3>Finish the build</h3>
    ${me ? "" : `<p class="muted">Pick your team under Teams below so the planner uses your money, spots and wins. Until then it plans a fresh $${TF.budget}, ${TF_SPOTS}-spot roster.</p>`}
    <div class="stats">
      <div><label>Money left</label><b>${tfMoney(cash)}</b></div>
      <div><label>On targets</label><b>${tfMoney(tgtCost)}</b></div>
      <div><label>$1 reserve</label><b>${tfMoney(open)}</b></div>
      <div><label>Free to spend</label><b class="${free < 0 ? "down" : "up"}">${tfMoney(free)}</b></div>
      <div><label>Open spots</label><b class="${U.over ? "down" : ""}">${U.over ? `${U.over} over` : `${Math.max(0, U.regOpen)} + ${U.kickOpen} K`}</b></div>
      <div><label>1sts (cap ${TF.firstCap})</label><b class="${firsts > TF.firstCap ? "down" : ""}">${firsts}</b></div>
    </div>
    ${free < 0 ? `<p class="down">Your targets cost more than you can spend. Lower a max bid or drop a target.</p>` : ""}
    ${U.over ? `<p class="down">Too many players: your wins and targets need ${U.regular} regular spots and the bylaws allow ${TF.regular} (plus ${TF.kickerSpots} for pick kickers only). Move ${U.over} to Backup.</p>` : ""}
    ${tRows ? "" : `<p class="muted">No targets yet. Star players in the Draft planner above, or tap a suggestion below.</p>`}
    ${gone.length ? `<p class="muted">Sold to someone else: ${gone.map((a) => esc(a.name)).join(", ")}. The plan has moved on without them.</p>` : ""}
    ${(s.avoid || []).length ? `<p class="muted">Avoiding: ${(s.avoid || []).map((id) => A.byId.get(id)).filter(Boolean).map((a) => `<button class="chip tf-xdel" data-id="${esc(a.id)}">${esc(a.name)} ×</button>`).join(" ")}</p>` : ""}
    <div class="toolbar"><span class="muted">Strategy</span><div class="chips">${stratChips}</div></div>
    <p class="muted">${esc(TF_STRATS[sel.k].note)} It fills your open starter slots first (biggest slots get the most money), then your ${TF.kickerSpots} pick spots and bench, keeping $1 for each spot left. Prices are live and the plan reruns after every sale you log. Lineups use projected 2027 points per game (2026 → 2027 shown; tap a number for the reasons: level, role, age, regression, year-2 jump, market news, availability), and each 2027 pick plays as the prospect likely at that slot.</p>
    ${sugg ? `<div class="chips">${sugg}</div>` : ""}
    <div class="cols">${lineupHtml(sel, `${TF_STRATS[sel.k].label} plan`, "Your wins and targets, completed at live prices")}
      ${others.map((p) => lineupHtml(p, TF_STRATS[p.k].label, "Same targets, another way to finish")).join("")}</div>`;
}


// ---------- Draft planner: a filterable board you star targets from, beside the lineup
// those targets make. Each target has a max bid and a priority: Must have and Want count
// toward your budget and lineup; Backup is a fallback you'd chase if a target goes
// elsewhere (listed under its position, not counted). Open starter slots show what the
// chosen strategy would buy there at live prices, so the lineup is always whole.
const TF_PRIO = [["must", "Must have"], ["want", "Want"], ["backup", "Backup"]];
function tfDeskRows(s, A, L) {
  const f = tfView.d, q = f.q.trim().toLowerCase();
  const tg = new Map((s.targets || []).map((t) => [t.id, t]));
  const avoid = new Set(s.avoid || []);
  const live = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const maxP = Number(f.max) || 0, maxAge = Number(f.age) || 0;
  let rows = A.all.filter((a) => !L.sold.has(a.id)
    && (f.pos === "ALL" || a.pos === f.pos)
    && (!q || a.name.toLowerCase().includes(q) || (a.team || "").toLowerCase() === q)
    && (!maxP || live(a) <= maxP)
    && (!maxAge || a.kind === "pick" || (a.age || 99) <= maxAge)
    && (f.only === "all" ? !avoid.has(a.id) : f.only === "targets" ? tg.has(a.id) : f.only === "avoid" ? avoid.has(a.id) : f.only === "edge" ? a.edge >= 3 && !avoid.has(a.id) : true));
  const key = { plan: (a) => -a.base, edge: (a) => -a.edge, ppg: (a) => -(a.ppg || 0), age: (a) => a.age || 99, value: (a) => -a.value }[f.sort] || ((a) => -a.base);
  rows.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
  const total = rows.length;
  rows = rows.slice(0, f.limit);
  const html = rows.map((a) => {
    const t = tg.get(a.id), lp = live(a);
    return `<tr class="${t ? "mine-row" : ""}" data-id="${esc(a.id)}">
      <td><button class="chip tf-star ${t ? "active" : ""}" data-id="${esc(a.id)}" title="${t ? "Remove target" : "Add as a target"}" aria-label="${t ? "Remove" : "Add"} ${esc(a.name)}">${t ? "★" : "☆"}</button></td>
      <td class="name" style="white-space:normal"><b>${esc(a.name)}</b><br><span class="muted small"><span class="pos pos-${a.pos}">${a.pos}</span> ${esc(a.team || "")}${a.age ? ` · ${Number(a.age).toFixed(0)}` : ""}${a.ppg ? ` · ${a.ppg.toFixed(1)} ppg` : ""}</span></td>
      <td class="num"><b>${tfMoney(lp)}</b>${Math.abs(lp - a.base) >= 1 ? `<br><span class="muted small">plan ${tfMoney(a.base)}</span>` : ""}</td>
      <td class="num hide-sm muted">${tfMoney(a.fair)}</td>
      <td class="num ${a.edge >= 3 ? "up" : a.edge <= -3 ? "down" : "muted"}">${a.edge >= 0 ? "+" : "−"}${tfMoney(Math.abs(a.edge))}</td>
      <td>${t ? `<input class="tf-dmax" data-id="${esc(a.id)}" type="number" min="1" inputmode="numeric" value="${t.max || lp}" style="width:62px" aria-label="Max bid" />
        <select class="tf-dprio" data-id="${esc(a.id)}" aria-label="Priority">${TF_PRIO.map(([k, l]) => `<option value="${k}" ${(t.tier || "want") === k ? "selected" : ""}>${l}</option>`).join("")}</select>`
        : `<button class="chip tf-davoid" data-id="${esc(a.id)}" title="${avoid.has(a.id) ? "Stop avoiding" : "Never plan for this one"}">${avoid.has(a.id) ? "Unavoid" : "Avoid"}</button>`}</td></tr>`;
  }).join("");
  return { html, total, shown: rows.length };
}

function tfDesk(s, A, teams, L) {
  const f = tfView.d;
  const me = s.mine != null ? teams[s.mine] : null;
  const live = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const won = me ? me.players.concat(me.picks).map((a) => ({ ...a, paid: a.price, won: true })) : [];
  const all = (s.targets || []).map((t) => ({ t, a: A.byId.get(t.id) })).filter((x) => x.a && !L.sold.has(x.a.id));
  const counted = all.filter((x) => (x.t.tier || "want") !== "backup");
  const backups = all.filter((x) => x.t.tier === "backup");
  const cash = me ? me.left : TF.budget;
  const committed = counted.reduce((t, x) => t + (x.t.max || live(x.a)), 0);
  const mine = won.concat(counted.map((x) => ({ ...x.a, paid: x.t.max || live(x.a), target: true, tier: x.t.tier || "want" })));
  const U = tfSpotUse(mine), reserve = U.open;
  const free = cash - committed - reserve;
  const avoid = new Set(s.avoid || []);
  const pool = A.all.filter((a) => !L.sold.has(a.id) && !avoid.has(a.id) && !mine.some((b) => b.id === a.id));
  const firsts = mine.filter((a) => a.kind === "pick" && a.round === 1).length;
  const plan = tfComplete(mine, cash - committed, reserve, firsts, pool, live, s.strategy || "value");
  const own = tfBestLineup(mine);
  const ownPts = own.pts;
  const ids = new Set(mine.map((a) => a.id));
  const tag = (a) => a.won ? `<span class="up small">won ${tfMoney(a.paid)}</span>` : a.target ? `<span class="small ${a.tier === "must" ? "up" : ""}">${a.tier === "must" ? "must" : "want"} ≤${tfMoney(a.paid)}</span>` : `<span class="muted small">suggested ~${tfMoney(live(a))}</span>`;
  const slotRow = (x) => {
    const a = x.a, sugg = a && !ids.has(a.id);
    return `<li class="starter" style="${sugg ? "opacity:.6" : ""}"><span><span class="pos pos-${x.label === "SF" ? "SF" : x.label === "FLEX" ? "FLEX" : x.label}">${x.label}</span> ${a ? `${sugg ? "<i>" : "<b>"}${esc(a.name)}${sugg ? "</i>" : "</b>"}` : `<span class="muted">open</span>`}</span>
      <span>${a ? `${(a.ppg || 0).toFixed(1)} · ${tag(a)}` : ""}</span></li>`;
  };
  const posCount = (p) => mine.filter((a) => a.pos === p).length;
  const bench = mine.filter((a) => !own.slots.some((x) => x.a && x.a.id === a.id));
  const byPos = {};
  backups.forEach((x) => (byPos[x.a.pos] = byPos[x.a.pos] || []).push(x.a));
  const used = TF.budget - cash + committed;
  const pct = Math.max(0, Math.min(100, (100 * used) / TF.budget));
  const R = tfDeskRows(s, A, L);
  const posChips = ["ALL", "QB", "RB", "WR", "TE", "PICK"].map((p) => `<button class="chip ${f.pos === p ? "active" : ""}" data-dpos="${p}">${p === "ALL" ? "All" : p === "PICK" ? "Picks" : p}</button>`).join("");
  const onlyChips = [["all", "Everyone"], ["targets", `My targets (${all.length})`], ["edge", "Bargains"], ["avoid", `Avoided (${(s.avoid || []).length})`]]
    .map(([k, l]) => `<button class="chip ${f.only === k ? "active" : ""}" data-donly="${k}">${l}</button>`).join("");
  const sortSel = [["plan", "Price"], ["edge", "Best edge"], ["ppg", "2027 points"], ["value", "Value"], ["age", "Youngest"]]
    .map(([k, l]) => `<option value="${k}" ${f.sort === k ? "selected" : ""}>${l}</option>`).join("");
  return `
  <h3>Draft planner</h3>
  <p class="muted">Star anyone to make them a target, set your max bid and how badly you want them. Your lineup (beside the board, or below it on a phone) fills in as you go; grey names are what the ${esc((TF_STRATS[s.strategy] || TF_STRATS.value).label.toLowerCase())} strategy would buy for the slots you haven't planned (change it under Finish the build). Backups don't count toward your money, they're who you chase if a target goes elsewhere.</p>
  <div class="tf-deskbar card small"><span><b>${own.slots.filter((x) => x.a).length}/11</b> starters · ${ownPts.toFixed(1)} pts/wk · <b class="${U.over ? "down" : ""}">${U.regular}/${TF.regular}</b> spots</span><span class="${free < 0 ? "down" : "up"}"><b>${tfMoney(free)}</b> free</span><a href="#tf-lineup">Lineup ↓</a></div>
  <div class="tf-desk">
    <div class="tf-desk-main">
      <div class="toolbar" style="flex-wrap:wrap"><div class="chips">${posChips}</div></div>
      <div class="toolbar" style="flex-wrap:wrap"><div class="chips">${onlyChips}</div></div>
      <div class="toolbar" style="flex-wrap:wrap">
        <input id="tf-dq" type="search" placeholder="Search name or NFL team" value="${esc(f.q)}" style="flex:1 1 220px;min-width:0" />
        <label class="muted small">Max $ <input id="tf-dmaxp" type="number" min="1" inputmode="numeric" value="${esc(f.max)}" style="width:62px" /></label>
        <label class="muted small">Age ≤ <input id="tf-dage" type="number" min="20" inputmode="numeric" value="${esc(f.age)}" style="width:52px" /></label>
        <label class="muted small">Sort <select id="tf-dsort">${sortSel}</select></label>
      </div>
      <div class="table-wrap" id="tf-desk-wrap" style="max-height:70vh;overflow:auto"><table id="tf-desk-board"><thead><tr><th></th><th>Player</th><th class="num" title="Live price (plan price under it when the room has moved it)">Live $</th><th class="num hide-sm" title="What our engine says he's worth">Fair $</th><th class="num" title="Fair minus plan: plus is a likely bargain">Edge</th><th>Your bid</th></tr></thead>
        <tbody id="tf-desk-rows">${R.html}</tbody></table></div>
      <p class="muted small" id="tf-desk-count">${R.shown} of ${R.total} shown${R.total > R.shown ? ` <button class="chip" id="tf-dmore">Show more</button>` : ""}</p>
    </div>
    <aside class="tf-desk-side card" id="tf-lineup">
      <h4 style="margin:0 0 6px">Your lineup <span class="muted">· ${ownPts.toFixed(1)} pts/wk planned${plan.lineup.pts > ownPts + 0.05 ? `, ${plan.lineup.pts.toFixed(1)} filled` : ""}</span></h4>
      <div style="height:8px;border-radius:4px;background:var(--hi);overflow:hidden;margin:4px 0"><div style="height:100%;width:${pct}%;background:${free < 0 ? "var(--bad)" : "var(--green)"}"></div></div>
      <p class="small" style="margin:0 0 8px">${tfMoney(used)} of ${tfMoney(TF.budget)} planned · <b class="${free < 0 ? "down" : "up"}">${tfMoney(free)} free</b> <span class="muted">after $1 for ${reserve} other spot${reserve === 1 ? "" : "s"}</span></p>
      ${free < 0 ? `<p class="down small">Over budget: lower a max bid or move someone to Backup.</p>` : ""}
      <ul>${plan.lineup.slots.map(slotRow).join("")}</ul>
      <p class="muted small" style="margin:8px 0 2px">Bench and picks (${bench.length})</p>
      <ul>${bench.map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : a.pos}</span> ${esc(a.name)}</span><span>${a.ppg ? `${a.ppg.toFixed(1)} · ` : ""}${tag(a)}</span></li>`).join("") || `<li class="muted">none yet</li>`}</ul>
      ${backups.length ? `<p class="muted small" style="margin:8px 0 2px">Backups</p><ul>${Object.entries(byPos).map(([p, xs]) => `<li><span><span class="pos pos-${p}">${p}</span> ${xs.map((a) => esc(a.name)).join(", ")}</span><span class="muted small">~${tfMoney(xs.reduce((t, a) => t + live(a), 0) / xs.length)} avg</span></li>`).join("")}</ul>` : ""}
      <p class="small muted" style="margin:8px 0 0">QB ${posCount("QB")} · RB ${posCount("RB")} · WR ${posCount("WR")} · TE ${posCount("TE")} · Picks ${posCount("PICK")} (1sts ${firsts}/${TF.firstCap})</p>
      <p class="small ${U.over ? "down" : "muted"}" style="margin:2px 0 0"><b>${U.regular} of ${TF.regular}</b> regular spots · <b>${U.kicker} of ${TF.kickerSpots}</b> kicker spots${U.picks > TF.kickerSpots ? ` <span class="muted">(picks past ${TF.kickerSpots} use regular spots)</span>` : ""}</p>
      ${U.over ? `<p class="down small">Too many players: the bylaws allow ${TF.regular} regular spots, and the other ${TF.kickerSpots} hold pick kickers only. Move ${U.over} to Backup or drop ${U.over === 1 ? "one" : U.over}.</p>` : ""}
      ${firsts > TF.firstCap ? `<p class="down small">That's more than ${TF.firstCap} firsts; the cap voids the extra one.</p>` : ""}
    </aside>
  </div>`;
}

function tfDeskBind(el, A, L, save0, s) {
  const redraw = () => safely("auction", renderAuction);
  const f = tfView.d;
  // Starring redraws the tab; keep the board where it was scrolled.
  const wrap = $("#tf-desk-wrap");
  if (wrap && f.scroll) wrap.scrollTop = f.scroll;
  const save = (fn) => { if (wrap) f.scroll = wrap.scrollTop; save0(fn); };
  const live = (id) => { const a = A.byId.get(id); return a ? Math.max(1, Math.round(L.live.get(id) ?? a.base)) : 1; };
  const bindRows = () => {
    el.querySelectorAll(".tf-star").forEach((b) => (b.onclick = () => save((x) => {
      const has = (x.targets || []).some((t) => t.id === b.dataset.id);
      x.targets = has ? x.targets.filter((t) => t.id !== b.dataset.id) : (x.targets || []).concat([{ id: b.dataset.id, max: live(b.dataset.id), tier: "want" }]);
      x.avoid = (x.avoid || []).filter((id) => id !== b.dataset.id);
    })));
    el.querySelectorAll(".tf-davoid").forEach((b) => (b.onclick = () => save((x) => {
      const has = (x.avoid || []).includes(b.dataset.id);
      x.avoid = has ? x.avoid.filter((id) => id !== b.dataset.id) : [...new Set((x.avoid || []).concat(b.dataset.id))];
    })));
    el.querySelectorAll(".tf-dmax").forEach((inp) => inp.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === inp.dataset.id); if (t) t.max = Math.max(1, Math.round(Number(inp.value)) || 1); })));
    el.querySelectorAll(".tf-dprio").forEach((sel) => sel.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === sel.dataset.id); if (t) t.tier = sel.value; })));
  };
  // Typing filters redraw just the board, so the box keeps focus.
  const rows = () => {
    const R = tfDeskRows(tfLoad(), A, L);
    $("#tf-desk-rows").innerHTML = R.html;
    $("#tf-desk-count").innerHTML = `${R.shown} of ${R.total} shown${R.total > R.shown ? ` <button class="chip" id="tf-dmore">Show more</button>` : ""}`;
    bindMore(); bindRows();
  };
  const bindMore = () => { const m = $("#tf-dmore"); if (m) m.onclick = () => { f.limit += 120; rows(); }; };
  $("#tf-dq").addEventListener("input", (e) => { f.q = e.target.value; f.limit = 80; rows(); });
  $("#tf-dmaxp").addEventListener("input", (e) => { f.max = e.target.value; rows(); });
  $("#tf-dage").addEventListener("input", (e) => { f.age = e.target.value; rows(); });
  $("#tf-dsort").onchange = (e) => { f.sort = e.target.value; rows(); };
  el.querySelectorAll("[data-dpos]").forEach((b) => (b.onclick = () => { f.pos = b.dataset.dpos; f.limit = 80; f.scroll = 0; redraw(); }));
  el.querySelectorAll("[data-donly]").forEach((b) => (b.onclick = () => { f.only = b.dataset.donly; f.limit = 80; f.scroll = 0; redraw(); }));
  bindMore(); bindRows();
}

async function renderAuction() {
  const el = $("#auction");
  if (!el) return;
  if (!tfData) {
    el.innerHTML = `<p class="muted">Loading values…</p>`;
    try { tfData = await (tfLoading ||= getJSON(`data/${TF.source}.json`)); }
    catch (e) { el.innerHTML = `<p class="error">Couldn't load player values (${esc(e.message)}).</p>`; tfLoading = null; return; }
  }
  if (!tfDevy) {
    try {
      const dv = await getJSON("devy.json");
      tfDevy = new Map(Object.values(dv.classes || {}).flat().map((r) => [String(r.name || "").toLowerCase().replace(/[^a-z]/g, ""), r]));
    } catch (e) { tfDevy = new Map(); console.error(`devy notes: ${e.message || e}`); }
  }
  if (!tfMirage) {
    try {
      const rows = await sleeperGet(`draft/${TF_MIRAGE_DRAFT}/picks`);
      const players = new Map(), picks = [];
      (rows || []).sort((a, b) => a.pick_no - b.pick_no).forEach((r) => {
        if ((r.metadata || {}).position === "K") picks.push(r.pick_no); else players.set(String(r.player_id), r.pick_no);
      });
      tfMirage = { players, picks: picks.slice(0, 48) };
    } catch (e) { tfMirage = { players: new Map(), picks: [] }; console.error(`mirage draft: ${e.message || e}`); }
  }
  await tfSyncMembers();
  const s = tfLoad();
  const fromSleeper = (i) => !!tfLeague.names[i];
  tfLeague.names.forEach((n, i) => { if (n) s.names[i] = n; });
  if (s.mine == null && tfLeague.me != null) s.mine = tfLeague.me;
  const joined = tfLeague.names.filter(Boolean).length;
  const A = tfAssets(tfData, tfMirage && tfMirage.players.size ? tfMirage : null);
  const teams = tfTeams(s, A);
  const L = tfLive(s, A, teams);
  const mine = s.mine != null ? teams[s.mine] : null;
  const hot = Math.round((L.factor - 1) * 100);
  const teamOpts = (sel) => teams.map((t) => `<option value="${t.i}" ${t.i === sel ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  const posChips = ["ALL", "QB", "RB", "WR", "TE", "PICK"].map((p) => `<button class="chip ${tfView.pos === p ? "active" : ""}" data-pos="${p}">${p === "ALL" ? "All" : p === "PICK" ? "Picks" : p}</button>`).join("");
  const q = tfView.q.toLowerCase();
  const rows = A.all.filter((a) => (tfView.sold || !L.sold.has(a.id)) && (tfView.pos === "ALL" || a.pos === tfView.pos) && (!q || a.name.toLowerCase().includes(q))).sort((a, b) => (tfView.sort === "edge" ? b.edge - a.edge : 0) || a.rank - b.rank).slice(0, 400);
  const saleOf = new Map(s.sales.map((x, k) => [x.id, { ...x, k }]));
  const row = (a) => {
    const sold = saleOf.get(a.id), live = L.live.get(a.id);
    const afford = mine && !sold && live != null ? (live <= mine.maxBid ? "" : ` class="down"`) : "";
    return `<tr class="${sold ? "muted" : ""}"><td class="num">${a.rank}</td><td class="name"${a.adp ? ` title="Mirage startup: pick ${a.adp} (${Math.ceil(a.adp / 12)}.${String(((a.adp - 1) % 12) + 1).padStart(2, "0")})"` : ""}>${esc(a.name)}${a.note ? ` <span class="muted">(${esc(a.note)})</span>` : ""}${a.adp ? ` <span class="muted small">M${a.adp}</span>` : ""}</td>
      <td><span class="pos pos-${a.pos}">${a.pos}</span></td><td class="muted">${esc(a.team)}</td><td class="num muted">${a.age ? Number(a.age).toFixed(0) : ""}</td>
      <td class="num">${fmt(a.value)}</td><td class="num" title="${esc(a.why || "")}">${a.ppg ? `${a.ppg.toFixed(1)}${a.ppg26 ? ` <span class="${a.ppg >= a.ppg26 + 0.5 ? "up" : a.ppg <= a.ppg26 - 0.5 ? "down" : "muted"}">${a.ppg >= a.ppg26 ? "↑" : "↓"}</span>` : ""}` : ""}</td><td class="num" title="${a.tier}">${tfMoney(a.base)}</td><td class="num muted">${tfMoney(a.fair)}</td>
      <td class="num ${a.edge >= 3 ? "up" : a.edge <= -3 ? "down" : "muted"}">${a.edge >= 0 ? "+" : "−"}${tfMoney(Math.abs(a.edge))}</td>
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

    ${tfRoomRead(s, A, teams, L)}
    ${tfDesk(s, A, teams, L)}
    ${tfPlanner(s, A, teams, L)}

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

    <h3>Price tiers</h3>
    <div class="stats">${TF_TIERS.map(([min, label], k) => {
      const hi = k ? TF_TIERS[k - 1][0] : Infinity, xs = A.all.filter((a) => a.rank <= A.n && a.base >= min && a.base < hi);
      const money = xs.reduce((t, a) => t + a.base, 0);
      return `<div><label>${label} ${k ? `$${Math.max(1, min)}-${hi - 1}` : `$${min}+`}</label><b>${xs.length} lots</b><br><span class="muted">${Math.round((100 * money) / (TF.teams * TF.budget))}% of the money</span></div>`;
    }).join("")}</div>
    <p class="muted">The Boneyard lesson: stars cost about what the curve says, the overpays came on young TEs and rookie RBs (bought at $40-$120, worth about 60% of that eight months later), and the bargains were prime-age QBs and WRs at $35-$70 and 2nd-4th round picks. ${A.all.filter((a) => a.rank <= A.n && a.base < 5).length} of the ${A.n} lots here should go for under $5, so keep $1 for every open spot and spend the rest on the top ${A.all.filter((a) => a.base >= 20).length} lots.</p>

    <h3>Price board</h3>
    <div class="toolbar"><div class="chips">${posChips}</div><div class="chips"><button class="chip ${tfView.sort === "plan" ? "active" : ""}" data-sort="plan">By price</button><button class="chip ${tfView.sort === "edge" ? "active" : ""}" data-sort="edge">Best edge</button></div>
      <input id="tf-q" type="search" placeholder="Search" value="${esc(tfView.q)}" />
      <label class="muted"><input id="tf-sold" type="checkbox" ${tfView.sold ? "checked" : ""}/> Show sold</label></div>
    <div class="table-wrap"><table id="tf-board"><thead><tr><th class="num">#</th><th>Asset</th><th>Pos</th><th>NFL</th><th class="num">Age</th><th class="num">Value</th><th class="num" title="Projected 2027 points per game in this league's scoring (tap a number for why)">2027 ppg</th>
      <th class="num" title="What the room is expected to pay">Plan $</th><th class="num" title="What it is worth in this league by our engine, on the same price curve">Fair $</th><th class="num" title="Fair $ minus Plan $: plus means a likely bargain">Edge</th><th class="num" title="Planned price rescaled to the money teams have left">Live $</th><th>Winner</th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody></table></div>
    <p class="muted">Value is the engine value for this league's scoring (superflex, TE 1.75 per catch, RB first-down bonus). Each 2027 pick kicker is valued at its slot; 1.01 is Jeremiah Smith.
      Plan $ is what the room is expected to pay: today's market value (sites average) blended with where the player went in Dynasty Mirage's startup (M = Mirage pick; 30% weight at 25 and under, 10% at 29+, since that startup still had 2026 to win), on the price curve The Boneyard's $500 auction showed, rescaled to ${tfMoney(TF.teams * TF.budget)} over ${A.n} lots, with half of that room's position habits, the TE premium it paid and half the 14-team scarcity. Fair $ is 70% our engine value for this league's scoring and 30% projected 2027 points over a 14-team replacement, on the same curve. Edge is the gap.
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
  const tfIdOf = (txt) => tfMatch(A, txt);
  const tmsg = (t) => { const m = $("#tf-tmsg"); if (m) m.textContent = t; };
  if ($("#tf-tgo")) $("#tf-tgo").onclick = () => {
    const a = tfIdOf($("#tf-tq").value); if (!a) { tmsg("No player or pick by that name."); return; }
    if (L.sold.has(a.id)) { tmsg(`${a.name} is already sold.`); return; }
    const mx = Math.round(Number($("#tf-tm").value)) || Math.round(L.live.get(a.id) ?? a.base);
    save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== a.id).concat([{ id: a.id, max: mx }]); x.avoid = (x.avoid || []).filter((id) => id !== a.id); });
  };
  if ($("#tf-xgo")) $("#tf-xgo").onclick = () => {
    const a = tfIdOf($("#tf-tq").value); if (!a) { tmsg("No player or pick by that name."); return; }
    save((x) => { x.avoid = [...new Set((x.avoid || []).concat(a.id))]; x.targets = (x.targets || []).filter((t) => t.id !== a.id); });
  };
  el.querySelectorAll(".tf-tadd").forEach((b) => (b.onclick = () => { const a = A.byId.get(b.dataset.id); if (a) save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== a.id).concat([{ id: a.id, max: Math.round(L.live.get(a.id) ?? a.base) }]); }); }));
  el.querySelectorAll(".tf-tdel").forEach((b) => (b.onclick = () => save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== b.dataset.id); })));
  el.querySelectorAll(".tf-xdel").forEach((b) => (b.onclick = () => save((x) => { x.avoid = (x.avoid || []).filter((id) => id !== b.dataset.id); })));
  el.querySelectorAll(".tf-tmax").forEach((inp) => inp.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === inp.dataset.id); if (t) t.max = Math.max(1, Math.round(Number(inp.value)) || 1); })));
  tfDeskBind(el, A, L, save, s);
  el.querySelectorAll("[data-strat]").forEach((b) => (b.onclick = () => save((x) => { x.strategy = b.dataset.strat; })));
  el.querySelectorAll("[data-sort]").forEach((b) => (b.onclick = () => { tfView.sort = b.dataset.sort; redraw(); }));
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

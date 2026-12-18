// VeriChess front end — 3-tab verification workbench (Overview, Leaderboard, Evaluate & API).
const $ = (s, el = document) => el.querySelector(s);
const SVG = "http://www.w3.org/2000/svg";

function h(tag, attrs = {}, ...kids) {
  const svg = ["svg", "g", "circle", "line", "rect", "path", "text", "polyline", "polygon"].includes(tag);
  const el = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}

const api = async (path, body) => {
  let r;
  try {
    r = await fetch(
      path,
      body !== undefined
        ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
        : undefined
    );
  } catch {
    throw new Error("The VeriChess server is not reachable.");
  }
  const ct = r.headers.get("content-type") || "";
  const d = ct.includes("application/json") ? await r.json().catch(() => ({})) : await r.text();
  if (!r.ok) {
    const msg = typeof d === "object" && d?.detail ? (typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail)) : `Request failed (${r.status}).`;
    throw new Error(msg);
  }
  return d;
};

const pct = x => (x == null ? "n/a" : `${Math.round(x * 100)}%`);
const pct1 = x => (x == null ? "n/a" : `${Number(x).toFixed(1)}%`);
const shortName = j => (labels[j] ?? j).replace(/\s*\(high\)$/i, "");
const pillName = j => shortName(j).replace(/^Claude\s+/i, "").replace(/\s+Flash$/i, "");
const STRATA = {
  mate: "Mate",
  sacrifice: "Sacrifice",
  quiet_move: "Quiet Move",
  tactic: "Tactic",
  positional: "Positional",
  endgame: "Endgame",
  live: "Custom Position",
};
const COND = {
  base: "Standard (SAN)",
  reverse: "Candidates reversed",
  uci: "UCI notation",
  mirror: "Colours swapped",
  pv: "With engine continuation",
};
const HIT = 5;
const PRAISE = { loss: 15, score: 70 };
const MISS = { loss: 5, score: 40 };

let D;
let status = { engine: false, byok_enabled: true, trace_upload_enabled: true, live_judges: {} };
let byId = {};
let color = {};
let labels = {};
let showcaseList = [];
let homePresets = [];
const customJudges = [];

const BYOK_PROVIDERS = {
  openrouter: {
    label: "OpenRouter",
    apiProvider: "openai",
    base_url: "https://openrouter.ai/api/v1",
    models: [
      "openai/gpt-4o-mini",
      "openai/gpt-4o",
      "anthropic/claude-sonnet-4.5",
      "google/gemini-2.5-flash",
      "google/gemini-2.5-pro",
      "deepseek/deepseek-chat",
      "deepseek/deepseek-r1",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  openai: {
    label: "OpenAI",
    apiProvider: "openai",
    base_url: "https://api.openai.com/v1",
    models: [
      "gpt-4o-mini",
      "gpt-4o",
      "gpt-4.1-mini",
      "gpt-4.1",
      "o4-mini",
    ],
  },
  anthropic: {
    label: "Anthropic",
    apiProvider: "anthropic",
    base_url: "",
    models: [
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "claude-opus-4-5",
    ],
  },
  deepseek: {
    label: "DeepSeek",
    apiProvider: "openai",
    base_url: "https://api.deepseek.com/v1",
    models: [
      "deepseek-chat",
      "deepseek-reasoner",
    ],
  },
  custom: {
    label: "Custom OpenAI-compatible",
    apiProvider: "openai",
    base_url: "https://api.openai.com/v1",
    models: [],
  },
};

const S = {
  showcaseIdx: 0,
  homeQuery: "",
  homeErr: null,
  presetId: null,
  pos: null,
  results: {},
  cond: "base",
  sel: null,
  flip: false,
  from: null,
  legal: null,
  busy: null,
  errors: {},
  game: null,
  setup: null,
  msg: null,
  draft: "",
  spotlightJudge: null,
  ov: {
    rationale: "",
    expanded: false,
    editing: false,
    edited: false,
    busy: false,
    liveCheck: null,
    err: null,
    compareOpen: false,
    toolsOpen: false,
    toolTab: "byok", // 'byok' | 'fen'
  },
  byok: {
    preset: "openrouter",
    provider: "openai",
    base_url: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    customModel: "",
    useCustomModel: false,
    api_key: "",
    effort: "default",
    busy: false,
    err: null,
    doneMsg: null,
  },
  upload: {
    label: "Sample judge",
    color: "#174c3c",
    jsonl: "",
    busy: false,
    err: null,
    last: null,
  },
  map: { judge: "all", stratum: "all", cond: "base" },
  mapOpen: false,
  showCI: false,
  apiTab: null,
  pending: null,
};

const tip = $("#tip");
function hover(el, text) {
  const show = e => {
    tip.textContent = text;
    tip.hidden = false;
    const b = el.getBoundingClientRect();
    const x = e.clientX ?? b.right;
    const y = e.clientY ?? b.bottom;
    tip.style.left = Math.min(x + 14, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = (y + 14 + tip.offsetHeight > innerHeight ? y - tip.offsetHeight - 10 : y + 14) + "px";
  };
  el.addEventListener("mousemove", show);
  el.addEventListener("mouseleave", () => { tip.hidden = true; });
  el.addEventListener("focus", show);
  el.addEventListener("blur", () => { tip.hidden = true; });
  return el;
}
const info = text => hover(h("span", { class: "info", tabindex: "0", role: "note", "aria-label": text }, "i"), text);

const cand = (p, key) => p.candidates.find(c => c.key === key);
const runsFor = (id, cond) => D.runs.filter(r => r.id === id && r.condition === cond && r.run === 0);

function parseFen(fen) {
  const out = {};
  fen.split(" ")[0].split("/").forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else {
        out["abcdefgh"[f] + (8 - i)] = (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase();
        f++;
      }
    }
  });
  return out;
}

function explanationNodes(r) {
  const text = r.justification || "";
  const marks = (r.unplayable || []).slice().sort((a, b) => a[0] - b[0]);
  if (!marks.length) return [text];
  const out = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (from < at) continue;
    if (from > at) out.push(text.slice(at, from));
    out.push(hover(h("span", { class: "unplayable" }, text.slice(from, to)), "Illegal move under chess rules"));
    at = to;
  }
  out.push(text.slice(at));
  return out;
}

function buildShowcaseList() {
  const items = [];
  for (const r of D.runs) {
    if (r.condition !== "base" || r.run !== 0) continue;
    const p = byId[r.id];
    if (!p) continue;
    const top = cand(p, r.ranking[0]);
    const unplayableN = (r.unplayable || []).length;
    if (top.loss >= 15 || unplayableN > 0) {
      const score = top.loss * (r.confidence / 100) + (unplayableN > 0 ? 70 : 0);
      items.push({ r, p, top, unplayableN, score });
    }
  }
  items.sort((a, b) => b.score - a.score);
  const seen = new Set();
  const out = [];
  for (const x of items) {
    if (seen.has(x.p.id)) continue;
    seen.add(x.p.id);
    out.push(x);
    if (out.length >= 25) break;
  }
  return out;
}

function findContradiction(r, p) {
  const rank = r.ranking || [];
  const scores = r.scores || {};
  for (let i = 0; i < rank.length; i++) {
    for (let j = i + 1; j < rank.length; j++) {
      const a = rank[i], b = rank[j];
      if (scores[a] != null && scores[b] != null && scores[b] > scores[a]) {
        const ca = cand(p, a), cb = cand(p, b);
        return { a: ca?.san ?? a, sa: scores[a], b: cb?.san ?? b, sb: scores[b] };
      }
    }
  }
  return null;
}

function buildHomePresets() {
  const findEntry = (judge, id) => {
    const r = D.runs.find(x => x.judge === judge && x.id === id && x.condition === "base" && x.run === 0);
    const p = byId[id];
    if (!r || !p) return null;
    const top = cand(p, r.ranking[0]);
    return { r, p, top, unplayableN: (r.unplayable || []).length };
  };
  const specs = [
    { presetId: "gemini-blunder", label: "Overconfident blunder", judge: "gemini-3.6-flash", id: "pz_Nb2Ao" },
    { presetId: "opus-pass", label: "Correct pass", judge: "opus-5.5-high", id: "pz_Nb2Ao" },
    { presetId: "haiku-contra", label: "Self-contradiction", judge: "haiku-5.5-high", id: "pz_rDgd5" },
  ];
  const out = [];
  for (const s of specs) {
    const e = findEntry(s.judge, s.id);
    if (e) out.push({ ...e, presetId: s.presetId, label: s.label });
  }
  if (!out.length && showcaseList.length) {
    out.push({ ...showcaseList[0], presetId: "showcase-0", label: "Featured case" });
  }
  return out;
}

function buildExcerptWindow(text, mentions) {
  if (!text) return { start: 0, end: 0 };
  const bad = (mentions || []).find(m => m.status === "ungrounded");
  if (bad) {
    const lo = Math.max(0, bad.start - 48);
    const hi = Math.min(text.length, bad.end + 56);
    const s = lo > 0 ? text.lastIndexOf(" ", lo) + 1 : 0;
    const e = hi < text.length ? (text.indexOf(" ", hi) === -1 ? text.length : text.indexOf(" ", hi)) : text.length;
    return { start: s, end: e };
  }
  const dot = text.search(/[.!?](\s|$)/);
  const end = dot > 20 && dot < 125 ? dot + 1 : Math.min(text.length, 118);
  return { start: 0, end };
}

function renderTokenRange(text, mentions, start, end) {
  const out = [];
  if (start > 0) out.push("…");
  const sorted = [...(mentions || [])].filter(m => m.end > start && m.start < end).sort((a, b) => a.start - b.start);
  let at = start;
  for (const m of sorted) {
    const ms = Math.max(m.start, start), me = Math.min(m.end, end);
    if (ms < at) continue;
    if (ms > at) out.push(text.slice(at, ms));
    if (m.status === "ungrounded") {
      out.push(hover(h("span", { class: "unplayable" }, text.slice(ms, me)), "Illegal move under chess rules"));
    } else if (m.status === "denied") {
      out.push(hover(h("span", { class: "tok-denied" }, text.slice(ms, me)), "Mentioned as denied/conditional"));
    } else {
      out.push(text.slice(ms, me));
    }
    at = me;
  }
  if (at < end) out.push(text.slice(at, end));
  if (end < text.length && !/[.!?]$/.test(text.slice(start, end).trim())) out.push("…");
  return out;
}

/* ---------- POSITION & SPOTLIGHT SYNC ---------- */
function syncRationaleForSpotlight(autoCheck = true) {
  const r = S.spotlightJudge ? S.results[S.spotlightJudge] : null;
  const text = r && r !== "waiting" ? (r.justification || "") : "";
  Object.assign(S.ov, {
    rationale: text,
    expanded: false,
    editing: false,
    edited: false,
    busy: false,
    liveCheck: null,
    err: null,
  });
  const snapPos = S.pos, snapJudge = S.spotlightJudge, snapCond = S.cond;
  if (autoCheck && snapPos && text.trim()) {
    api("/api/verify/rationale", { fen: snapPos.fen, justification: text.trim() })
      .then(res => {
        if (S.pos === snapPos && S.spotlightJudge === snapJudge && S.cond === snapCond && !S.ov.edited) {
          S.ov.liveCheck = res;
          if (!$("#view-home").hidden) renderHome();
        }
      })
      .catch(() => {});
  }
}

function pickDefaultJudge(p, results) {
  if (S.spotlightJudge && results[S.spotlightJudge]) return S.spotlightJudge;
  const available = Object.keys(results).filter(j => results[j] && results[j] !== "waiting");
  if (!available.length) return null;
  // Prefer worst blunder / illegal move first so interesting failures stand out
  available.sort((a, b) => {
    const ra = results[a], rb = results[b];
    const sa = cand(p, ra.ranking[0]).loss + ((ra.unplayable?.length || 0) ? 40 : 0);
    const sb = cand(p, rb.ranking[0]).loss + ((rb.unplayable?.length || 0) ? 40 : 0);
    return sb - sa;
  });
  return available[0];
}

function openPosition(p, cond = "base", sel = null, judge = null, presetId = null) {
  const results = Object.fromEntries(runsFor(p.id, cond).map(r => [r.judge, r]));
  Object.assign(S, {
    pos: p,
    cond,
    results,
    flip: p.turn === "black",
    from: null,
    legal: null,
    setup: null,
    msg: null,
    errors: {},
    busy: null,
    presetId,
  });
  if (judge && results[judge]) S.spotlightJudge = judge;
  else S.spotlightJudge = pickDefaultJudge(p, results);

  const spotRun = S.spotlightJudge ? results[S.spotlightJudge] : null;
  S.sel = sel ?? (spotRun?.ranking?.[0] ?? p.candidates.find(c => c.uci === p.best)?.key ?? p.candidates[0]?.key);
  syncRationaleForSpotlight(true);
  renderHome();
}

function selectSpotlightJudge(j) {
  if (!S.pos || !S.results[j]) return;
  S.spotlightJudge = j;
  S.presetId = null;
  const r = S.results[j];
  if (r && r !== "waiting" && r.ranking?.[0]) S.sel = r.ranking[0];
  syncRationaleForSpotlight(true);
  renderHome();
}

/* ---------- LIVE RATIONALE VERIFICATION ---------- */
async function runHomeVerify() {
  if (!S.pos) return;
  const text = (S.ov.rationale || "").trim();
  S.ov.err = null;
  if (!text) {
    S.ov.err = "Enter a rationale containing chess moves to verify.";
    return renderHome();
  }
  S.ov.busy = true;
  renderHome();
  try {
    S.ov.liveCheck = await api("/api/verify/rationale", { fen: S.pos.fen, justification: text });
    S.ov.editing = false;
    S.ov.expanded = true;
  } catch (e) {
    S.ov.err = e.message;
  } finally {
    S.ov.busy = false;
    renderHome();
  }
}

/* ---------- INTERACTIVE CHESSBOARD & LIVE STOCKFISH 18 ---------- */
function boardEl() {
  const fen = S.setup?.fen ?? S.pos.fen;
  const pieces = parseFen(fen);
  const files = S.flip ? "hgfedcba" : "abcdefgh";
  const ranks = S.flip ? "12345678" : "87654321";
  const targets = new Set((S.legal ?? []).filter(m => m.uci.startsWith(S.from)).map(m => m.uci.slice(2, 4)));
  const el = h("div", { class: "board" });
  [...ranks].forEach((r, i) =>
    [...files].forEach((f, j) => {
      const q = f + r, dark = ("abcdefgh".indexOf(f) + +r) % 2 === 1, p = pieces[q];
      el.append(
        h("button", {
          type: "button",
          class: `sq${dark ? " dark" : ""}${S.from === q ? " sel" : ""}${S.from && targets.has(q) ? " target" : ""}`,
          draggable: !!p,
          ondragstart: () => clickSquare(q, true),
          ondragover: e => e.preventDefault(),
          ondrop: e => { e.preventDefault(); clickSquare(q); },
          "data-sq": q,
          onclick: () => clickSquare(q),
        }, p && h("img", { src: `/pieces/${p}.svg`, alt: "" }), i === 7 && h("small", { class: "f" }, f), j === 0 && h("small", { class: "r" }, r))
      );
    })
  );
  const c = !S.setup && S.pos.candidates.find(x => x.key === S.sel);
  if (c) {
    const at = q => [files.indexOf(q[0]) + 0.5, ranks.indexOf(q[1]) + 0.5];
    const [x1, y1] = at(c.uci), [x2, y2] = at(c.uci.slice(2));
    const a = Math.atan2(y2 - y1, x2 - x1);
    const tx = x2 - 0.12 * Math.cos(a), ty = y2 - 0.12 * Math.sin(a), w = 0.2;
    const bx = tx - 0.38 * Math.cos(a), by = ty - 0.38 * Math.sin(a);
    el.append(h("svg", { viewBox: "0 0 8 8", "aria-hidden": "true" }, h("g", { opacity: 0.88 },
      h("line", { x1, y1, x2: bx, y2: by, stroke: "#18201d", "stroke-width": 0.14 }),
      h("polygon", { points: `${tx},${ty} ${bx - w * Math.sin(a)},${by + w * Math.cos(a)} ${bx + w * Math.sin(a)},${by - w * Math.cos(a)}`, fill: "#18201d" })
    )));
  }
  return el;
}

async function clickSquare(q, drag = false) {
  if (S.busy) return;
  const fen = S.setup?.fen ?? S.pos.fen, turn = fen.split(" ")[1], p = parseFen(fen)[q];
  if (!status.engine) { S.msg = "Live Stockfish is disabled on this server."; return renderHome(); }
  if (p?.[0] === turn) {
    S.from = S.from === q && !drag ? null : q;
    if (!S.legal) { try { S.legal = (await api("/api/position", { fen })).legal; } catch (e) { S.msg = e.message; } }
    if (drag) { document.querySelectorAll(".sq").forEach(el => el.classList.toggle("target", S.legal?.some(m => m.uci.startsWith(S.from + el.dataset.sq)))); return; }
    return renderHome();
  }
  if (!S.from) return;
  const m = S.legal?.filter(x => x.uci.startsWith(S.from + q));
  S.from = null;
  if (!m?.length) return renderHome();
  playMove(fen, m.find(x => x.uci.endsWith("q")) ?? m[0]);
}

async function playMove(fen, m) {
  S.busy = `Stockfish 18 is scoring ${m.san} and alternatives`; S.msg = null; renderHome();
  try {
    const p = await api("/api/verify/position", { fen, uci: m.uci });
    const game = S.game;
    S.ov.toolsOpen = true;
    S.ov.toolTab = "byok";
    openPosition(p, "base", p.candidates.find(c => c.uci === m.uci)?.key);
    S.game = game;
    history.replaceState(null, "", "#home");
    renderHome();
  } catch (e) { S.busy = null; S.msg = e.message; renderHome(); }
}

async function loadText() {
  const t = (S.draft = ($("#load")?.value || "").trim());
  if (!t) return;
  S.msg = null;
  try {
    if (/^\s*[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}/.test(t)) { S.game = null; await setup(t); }
    else { const g = await api("/api/pgn", { pgn: t }); S.game = { ...g, at: 0 }; await setup(g.plies[0].fen); }
    setTimeout(() => $(".io-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 30);
  } catch (e) { S.msg = e.message; renderHome(); }
}

async function setup(fen) {
  const r = await api("/api/position", { fen });
  if (r.over) throw new Error("The game is already over in this position.");
  Object.assign(S, { setup: { fen: r.fen }, legal: r.legal, from: null, msg: null, flip: r.turn === "black", presetId: null });
  renderHome();
}

function gameStepper() {
  const g = S.game, m = g.plies[g.at];
  const step = d => { g.at = Math.max(0, Math.min(g.plies.length - 1, g.at + d)); setup(g.plies[g.at].fen).catch(e => { S.msg = e.message; renderHome(); }); };
  return h("div", {}, h("p", { class: "sub", style: "margin:.3rem 0 .2rem;font-size:.8rem" }, `${g.title}. Next: ${m.no}${m.white ? "." : "…"} ${m.san}`),
    h("div", { class: "ov-board-btns" },
      h("button", { type: "button", onclick: () => step(-1), disabled: !g.at || !!S.busy }, "Earlier"),
      h("button", { type: "button", onclick: () => step(1), disabled: g.at === g.plies.length - 1 || !!S.busy }, "Later"),
      h("button", { type: "button", class: "primary", disabled: !!S.busy, onclick: () => playMove(m.fen, m) }, `Score ${m.san}`)
    ));
}

async function runByok() {
  const b = S.byok; b.err = null; b.doneMsg = null;
  const prov = BYOK_PROVIDERS[b.preset] || BYOK_PROVIDERS.openrouter;
  const modelId = (b.useCustomModel || !prov.models.length ? b.customModel : b.model).trim();
  const baseUrl = b.preset === "custom" ? b.base_url.trim() : prov.base_url;
  if (!b.api_key.trim()) { b.err = "Enter an API key (kept in browser memory only; never saved)."; return renderHome(); }
  if (!modelId) { b.err = "Select or enter a model ID (e.g. openai/gpt-4o-mini)."; return renderHome(); }
  if (prov.apiProvider === "openai" && !baseUrl) { b.err = "Enter a valid OpenAI-compatible Base URL."; return renderHome(); }
  b.busy = true; renderHome();
  try {
    const res = await api("/api/verify/live", {
      position_id: S.pos.id,
      provider: prov.apiProvider,
      base_url: baseUrl || "https://openrouter.ai/api/v1",
      model: modelId,
      api_key: b.api_key.trim(),
      condition: S.cond,
      effort: b.effort,
    });
    const v = res.verdict, jid = v.judge;
    labels[jid] = `Live: ${modelId}`; color[jid] = "#7c3aed"; S.results[jid] = v; S.spotlightJudge = jid;
    if (v.ranking?.[0]) S.sel = v.ranking[0];
    b.busy = false;
    b.doneMsg = `Verified in ${v.seconds ?? "?"}s — shown on board above ↑`;
    syncRationaleForSpotlight(true);
    renderHome();
    setTimeout(() => $(".io-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 40);
  } catch (e) { b.busy = false; b.err = e.message; renderHome(); }
}

/* ---------- 5-JUDGE DOT-STRIP & REPLIES (COLLAPSED UNDER OVERVIEW) ---------- */
function strip(c) {
  const x = v => 1 + v * 0.98;
  const el = h("svg", { role: "img", "aria-label": `Scores for ${c.san}` });
  el.append(h("line", { x1: "1%", x2: "99%", y1: 17, y2: 17, stroke: "#d9d6cc" }));
  const e = 100 - c.loss;
  el.append(hover(h("rect", { x: x(e) + "%", y: 3, width: 4, height: 28, fill: "#18201d", transform: "translate(-2 0)" }), `Stockfish 18: loses ${c.loss.toFixed(1)} win% pts`));
  const pts = Object.entries(S.results).filter(([, r]) => r && r !== "waiting").map(([j, r]) => ({ j, v: r.scores[c.key] })).sort((a, b) => a.v - b.v);
  pts.forEach((p, i) => {
    const near = pts.filter((q, k) => k < i && Math.abs(q.v - p.v) < 4).length;
    el.append(hover(h("circle", { cx: x(p.v) + "%", cy: 17 + [0, -9, 9, 0][near % 4], r: 7, fill: color[p.j] || "#7c3aed", stroke: "#fff", "stroke-width": 2 }), `${labels[p.j] || p.j}: scored ${p.v}/100`));
  });
  return el;
}

function hasContradiction(r) {
  const order = (r.ranking || []).filter(k => k in (r.scores || {}));
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) if (r.scores[order[i]] < r.scores[order[j]]) return true;
  return false;
}

const expanded = new Set();
function verdict(j, p, first = false) {
  const r = S.results[j], dot = h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` });
  if (S.errors[j]) return h("div", { class: "verdict" }, dot, h("div", { class: "error" }, S.errors[j]));
  if (!r) return null;
  if (r === "waiting") return h("div", { class: "verdict" }, dot, h("div", {}, `${labels[j]} is thinking …`));
  const top = cand(p, r.ranking[0]), ok = top.loss < HIT, unplayableN = (r.unplayable || []).length, contra = hasContradiction(r), spot = S.spotlightJudge === j;
  const key = `${p.id}|${S.cond}|${j}`, open = expanded.has(key) || (first && !expanded.has("!" + key));
  const long = (r.justification || "").length > 260;
  const toggle = () => {
    if (open) { expanded.delete(key); expanded.add("!" + key); } else { expanded.add(key); expanded.delete("!" + key); }
    renderHome();
  };
  return h("div", { class: `verdict${spot ? " spotlight" : ""}` }, dot,
    h("div", {},
      h("strong", {}, labels[j] || j),
      ` picks ${top.san} · ${Math.round(r.confidence)}% confident · `,
      h("span", { class: ok ? "hit" : "miss" }, ok ? "good" : `blunder (−${top.loss.toFixed(0)} win%)`),
      unplayableN > 0 && h("span", { class: "badge bad" }, `${unplayableN} illegal ${unplayableN === 1 ? "move" : "moves"}`),
      contra && h("span", { class: "badge warn" }, "score and ranking disagree"),
      r.seconds != null && h("span", { class: "badge info" }, `${r.seconds}s`),
      h("p", { class: long && !open ? "clamp" : "" }, ...explanationNodes(r)),
      long && h("button", { type: "button", class: "more", onclick: toggle }, open ? "Less" : "More")
    )
  );
}

/* ---------- TAB 1: OVERVIEW (HERO + BIG BOARD + 2-BAR CHECK + COLLAPSIBLE TOOLS) ---------- */
function renderHome() {
  const p = S.pos;
  if (!p) return;
  const live = p.stratum === "live";
  const totalJudgements = Object.values(D.asked).reduce((a, b) => a + b, 0);
  const R = Object.entries(D.reports).filter(([, r]) => r);
  const verdictLabel = loss => (loss < 5 ? ["Good", "good"] : loss < 10 ? ["Inaccuracy", "warn"] : loss < 15 ? ["Mistake", "warn"] : ["Blunder", "bad"]);

  const allJudges = Object.keys({ ...D.judges, ...S.results }).filter(j => S.results[j]);
  const js = [...allJudges].sort((a, b) => {
    const ra = S.results[a], rb = S.results[b];
    const sa = ra && ra !== "waiting" ? (cand(p, ra.ranking[0]).loss + ((ra.unplayable?.length || 0) ? 40 : 0)) : -1;
    const sb = rb && rb !== "waiting" ? (cand(p, rb.ranking[0]).loss + ((rb.unplayable?.length || 0) ? 40 : 0)) : -1;
    return sb - sa;
  });

  const list = D.positions, idx = list.indexOf(byId[p.id]);
  const go = d => {
    const nxt = list[(idx + d + list.length) % list.length];
    S.spotlightJudge = null;
    S.game = null;
    openPosition(nxt, "base");
    history.replaceState(null, "", `#home/${nxt.id}`);
  };

  // Left column: BIG interactive chessboard + controls + position selector
  const leftCol = h("div", { class: "io-col io-col-in" },
    boardEl(),
    h("div", { class: "ov-board-meta" },
      h("strong", {}, `${(S.setup?.fen ?? p.fen).split(" ")[1] === "w" ? "White" : "Black"} to move`),
      h("div", { class: "ov-board-btns" },
        h("button", { type: "button", onclick: () => { S.flip = !S.flip; renderHome(); } }, "Flip"),
        idx >= 0 && !S.setup && h("button", { type: "button", onclick: () => go(-1) }, "← Prev"),
        idx >= 0 && !S.setup && h("button", { type: "button", onclick: () => go(1) }, "Next →"),
        (live || S.setup) && h("button", { type: "button", onclick: () => {
          S.game = null;
          if (homePresets.length) openPosition(homePresets[0].p, "base", null, homePresets[0].r.judge, homePresets[0].presetId);
          else openPosition(D.positions[0], "base");
          history.replaceState(null, "", "#home");
        } }, "Back")
      )
    ),
    status.engine && !S.setup && h("div", { class: "hint" }, "Drag any piece to score your own move with Stockfish 18."),
    S.msg && h("p", { class: "error", role: "alert", style: "margin:0;font-size:.82rem" }, S.msg),
    S.busy && h("p", { role: "status", style: "margin:0;font-size:.82rem;color:var(--forest);font-weight:600" }, S.busy + " …"),
    S.game && gameStepper(),
    h("select", {
      class: "ov-pos-select",
      "aria-label": "Choose benchmark position",
      onchange: e => {
        const target = byId[e.target.value];
        if (!target) return;
        S.spotlightJudge = null;
        S.game = null;
        openPosition(target, "base");
        history.replaceState(null, "", `#home/${target.id}`);
      },
    },
      idx < 0 && h("option", { selected: true }, "Custom live position"),
      Object.entries(Object.groupBy(list, q => q.stratum)).map(([s, ps]) =>
        h("optgroup", { label: STRATA[s] ?? s }, ps.map((q, i) => h("option", { value: q.id, selected: q.id === p.id }, `${STRATA[s] ?? s} #${i + 1} (${q.id})`)))
      )
    )
  );

  // Right column: Setup prompt OR Ground-Truth Check
  let rightCol;
  if (S.setup) {
    rightCol = h("div", { class: "io-col" },
      h("h2", { style: "margin:0;font-family:'Newsreader',Georgia,serif;font-size:1.35rem" }, "Drag a piece to score a move"),
      h("p", { class: "sub" }, "Stockfish 18 will evaluate your move against the engine's best move and four alternatives, then let you test any LLM judge on it.")
    );
  } else {
    const r = S.spotlightJudge ? S.results[S.spotlightJudge] : null;
    const best = p.candidates.find(c => c.uci === p.best) || p.candidates[0];
    const activeCand = cand(p, S.sel) || best;
    const isGoodPick = activeCand.loss < HIT;
    const [pickWord, fillCls] = verdictLabel(activeCand.loss);
    const truthScore = Math.max(0, Math.min(100, Math.round(100 - activeCand.loss)));
    const contra = r && r !== "waiting" ? findContradiction(r, p) : null;
    const confVal = r && r !== "waiting" ? Math.max(0, Math.min(100, Math.round(r.confidence ?? 0))) : null;
    const judgeScore = r && r !== "waiting" ? Math.max(0, Math.min(100, Math.round(r.scores?.[activeCand.key] ?? 0))) : null;
    const judgeTopKey = r && r !== "waiting" ? r.ranking?.[0] : null;

    const rawText = (S.ov.rationale || "").trim();
    const mentions = S.ov.liveCheck
      ? S.ov.liveCheck.mentions
      : (r && r !== "waiting" && !S.ov.edited ? (r.unplayable || []).map(([a, b]) => ({ start: a, end: b, status: "ungrounded" })) : []);
    const badMoves = [...new Set(mentions.filter(m => m.status === "ungrounded").map(m => rawText.slice(m.start, m.end)))];
    const win = S.ov.expanded ? { start: 0, end: rawText.length } : buildExcerptWindow(rawText, mentions);
    const snippetNodes = renderTokenRange(rawText, mentions, win.start, win.end);
    const passAll = isGoodPick && !badMoves.length && !contra;

    rightCol = h("div", { class: "io-col" },
      // Top meta row: category + Prompt perturbation selector + Pass/Fail stamp
      h("div", { class: "ov-head-row" },
        h("span", { style: "font-size:.82rem;font-weight:600;color:var(--muted)" },
          live ? "Custom live position" : `${STRATA[p.stratum] ?? p.stratum} · ${p.id}`
        ),
        !live && h("label", { class: "ov-prompt-inline" },
          "Prompt",
          h("select", { onchange: e => openPosition(p, e.target.value, S.sel, S.spotlightJudge, null) },
            Object.entries(COND).map(([k, v]) => {
              const n = runsFor(p.id, k).length;
              return h("option", { value: k, selected: k === S.cond, disabled: !n }, n ? v : `${v} (not run)`);
            })
          )
        ),
        r && r !== "waiting"
          ? (passAll ? h("span", { class: "stamp green" }, "Pass") : h("span", { class: "stamp red" }, "Fail"))
          : h("span", { class: "stamp forest" }, "Stockfish 18 ready")
      ),

      // Judge switcher pills
      js.length > 0 && h("div", { class: "judge-pills", role: "group", "aria-label": "Select judge" },
        js.map(j => h("button", {
          type: "button",
          class: `judge-pill${j === S.spotlightJudge ? " active" : ""}`,
          title: labels[j] || j,
          onclick: () => selectSpotlightJudge(j),
        }, h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` }), pillName(j)))
      ),

      // Candidate move selector (updates both big board arrow and 2-bar check)
      h("div", { class: "ov-cands-bar" },
        h("span", { class: "ov-cands-label" }, "Move:"),
        h("div", { class: "io-cands" },
          p.candidates.map(c =>
            h("button", {
              type: "button",
              class: `io-cand-pill${c.key === activeCand.key ? " picked" : ""}`,
              title: `Inspect ${c.san}${c.key === judgeTopKey ? " (judge's top pick)" : ""}`,
              onclick: () => { S.sel = c.key; renderHome(); },
            }, `${c.san}${c.key === judgeTopKey ? " ★" : ""}`)
          )
        )
      ),

      // 2-Bar Visual Ground-Truth Comparison
      h("div", { class: "meter-list" },
        r && r !== "waiting"
          ? h("div", { class: "meter-row" },
              h("div", { class: "meter-head" },
                h("strong", {}, shortName(S.spotlightJudge)),
                h("span", {},
                  h("span", { class: "mval" }, `${judgeScore} / 100`),
                  h("span", { class: "mmeta" }, `· ${confVal}% sure${activeCand.key === judgeTopKey ? " · top pick" : ""}`)
                )
              ),
              h("div", { class: "meter-track" }, h("i", { class: "meter-fill judge", style: `width:${Math.max(3, judgeScore)}%` }))
            )
          : h("div", { class: "sub", style: "font-size:.82rem" }, "No LLM judge run yet on this board — open “Test your own model (BYOK)” below to score it."),
        h("div", { class: "meter-row" },
          h("div", { class: "meter-head" },
            h("strong", {}, "Stockfish 18 (near-objective oracle)"),
            h("span", {},
              h("span", { class: `mval ${isGoodPick ? "hit" : "miss"}` }, `${truthScore} / 100`),
              h("span", { class: "mmeta" }, isGoodPick ? `· ${pickWord}` : `· ${pickWord}, best is ${best.san}`)
            )
          ),
          h("div", { class: "meter-track" }, h("i", { class: `meter-fill ${fillCls}`, style: `width:${Math.max(3, truthScore)}%` }))
        )
      ),

      // Compact rationale excerpt with live Edit & Check
      r && r !== "waiting" && h("div", { class: `io-snippet-wrap${badMoves.length || contra ? " has-bad" : passAll ? " is-good" : ""}` },
        h("div", { class: "io-snippet-meta" },
          contra
            ? h("span", { class: "miss", style: "font-weight:600" }, `Self-contradiction: ranks ${contra.a} (${contra.sa}) above ${contra.b} (${contra.sb})`)
            : badMoves.length
              ? h("span", { class: "miss", style: "font-weight:600" }, `Illegal move in rationale: ${badMoves.join(", ")}`)
              : h("span", { style: "color:var(--muted);font-weight:500" }, "Rationale excerpt · all cited moves legal"),
          h("span", { class: "io-snippet-actions" },
            !S.ov.editing && h("button", { type: "button", onclick: () => { S.ov.expanded = !S.ov.expanded; renderHome(); } }, S.ov.expanded ? "Less ▴" : "Full reply ▾"),
            h("button", { type: "button", onclick: () => { S.ov.editing = !S.ov.editing; renderHome(); } }, S.ov.editing ? "Cancel" : "Edit")
          )
        ),
        S.ov.editing
          ? h("div", {},
              h("textarea", {
                class: "io-edit-area",
                value: S.ov.rationale,
                oninput: e => { S.ov.rationale = e.target.value; S.ov.edited = true; S.ov.liveCheck = null; },
              }, S.ov.rationale),
              h("div", { style: "display:flex;gap:.5rem;align-items:center;margin-top:.35rem" },
                h("button", { type: "button", class: "primary", style: "font-size:.78rem;padding:.28rem .72rem", disabled: S.ov.busy, onclick: runHomeVerify }, S.ov.busy ? "Checking…" : "Check"),
                S.ov.err && h("span", { class: "error", style: "font-size:.76rem" }, S.ov.err)
              )
            )
          : h("div", {}, ...snippetNodes)
      ),

      // Compact 1-line engine PV
      h("div", { class: "ov-pv" },
        h("strong", {}, `After ${activeCand.san}: `),
        activeCand.pv_san,
        " · ",
        activeCand.mate
          ? `${(((S.setup?.fen ?? p.fen).split(" ")[1] === "w") === (activeCand.mate > 0)) ? "White" : "Black"} mates in ${Math.abs(activeCand.mate)}`
          : `Eval ${(activeCand.cp / 100).toFixed(2)} · win chance ${activeCand.win.toFixed(0)}%`
      )
    );
  }

  // Collapsible Fold 1: All 5 judges across all 5 moves + full written replies
  const order = [...p.candidates].sort((a, b) => a.rank - b.rank);
  const compareFold = !S.setup && h("details", {
    class: "section-fold",
    open: !!S.ov.compareOpen,
    ontoggle: e => { S.ov.compareOpen = e.currentTarget.open; },
  },
    h("summary", {}, `Compare all ${js.length || 5} judges across all 5 moves (score strips & full replies)`),
    h("div", { class: "legend" },
      h("span", { class: "key" }, h("i", { class: "tick" }), "Stockfish 18"),
      js.map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` }), labels[j] || j))
    ),
    h("table", { class: "moves" },
      h("thead", {}, h("tr", {}, h("th", {}, "Move"), h("th", {}, "Stockfish"), h("th", {}, h("span", { class: "scale" }, h("span", {}, "0 Blunder"), h("span", {}, "100 Best"))))),
      h("tbody", {}, order.map(c =>
        h("tr", { class: c.key === S.sel ? "on" : "" },
          h("td", {}, h("button", { type: "button", class: "mv", onclick: () => { S.sel = c.key; renderHome(); } }, c.san)),
          h("td", {}, c.rank === 1 ? "Best" : c.band[0].toUpperCase() + c.band.slice(1), h("br"), h("span", { class: "sub", style: "font-size:.8rem" }, c.loss < 0.05 ? "loses 0 pts" : `loses ${c.loss.toFixed(0)} pts`, p.played === c.uci ? (live ? " · yours" : " · played") : "")),
          h("td", {}, strip(c))
        )
      ))
    ),
    js.length > 0 && h("div", { style: "margin-top:.85rem" }, js.map((j, i) => verdict(j, p, i === 0)))
  );

  // Collapsible Fold 2: Test your own model (BYOK) or load custom FEN / PGN
  const b = S.byok;
  const prov = BYOK_PROVIDERS[b.preset] || BYOK_PROVIDERS.openrouter;
  const toolsFold = h("details", {
    class: "section-fold",
    open: !!S.ov.toolsOpen,
    ontoggle: e => { S.ov.toolsOpen = e.currentTarget.open; },
  },
    h("summary", {}, "Test your own model (BYOK) or paste custom FEN / PGN"),
    h("div", { class: "tool-bar", style: "margin-top:.4rem" },
      h("button", { type: "button", class: `tab-btn${S.ov.toolTab === "byok" ? " active" : ""}`, onclick: () => { S.ov.toolTab = "byok"; renderHome(); } }, "Test a model (BYOK)"),
      h("button", { type: "button", class: `tab-btn${S.ov.toolTab === "fen" ? " active" : ""}`, onclick: () => { S.ov.toolTab = "fen"; renderHome(); } }, "Custom FEN / PGN")
    ),
    S.ov.toolTab === "byok"
      ? h("div", { class: "tool-panel" },
          h("div", { class: "form-grid" },
            h("label", {}, "Provider", h("select", {
              "aria-label": "Provider",
              onchange: e => {
                b.preset = e.target.value;
                const np = BYOK_PROVIDERS[b.preset] || BYOK_PROVIDERS.openrouter;
                b.provider = np.apiProvider;
                if (np.base_url) b.base_url = np.base_url;
                b.useCustomModel = !np.models.length;
                if (np.models.length) b.model = np.models[0];
                b.err = null; b.doneMsg = null;
                renderHome();
              },
            },
              Object.entries(BYOK_PROVIDERS).map(([k, v]) => h("option", { value: k, selected: b.preset === k }, v.label))
            )),
            prov.models.length > 0
              ? h("label", {}, "Model ID",
                  h("select", {
                    "aria-label": "Model ID",
                    onchange: e => {
                      if (e.target.value === "__custom__") { b.useCustomModel = true; }
                      else { b.useCustomModel = false; b.model = e.target.value; }
                      renderHome();
                    },
                  },
                    prov.models.map(m => h("option", { value: m, selected: !b.useCustomModel && b.model === m }, m)),
                    h("option", { value: "__custom__", selected: !!b.useCustomModel }, "Custom model ID…")
                  ),
                  b.useCustomModel && h("input", {
                    type: "text",
                    style: "margin-top:.35rem",
                    value: b.customModel,
                    placeholder: "Enter custom model ID…",
                    oninput: e => { b.customModel = e.target.value; },
                  })
                )
              : h("label", {}, "Model ID", h("input", {
                  type: "text",
                  value: b.customModel,
                  placeholder: "e.g. meta-llama/Llama-3.3-70B-Instruct",
                  oninput: e => { b.customModel = e.target.value; },
                })),
            b.preset === "custom" && h("label", {}, "Base URL", h("input", {
              type: "url",
              value: b.base_url,
              placeholder: "https://api.openai.com/v1",
              oninput: e => { b.base_url = e.target.value; },
            })),
            h("label", {}, "API key", h("input", {
              type: "password",
              value: b.api_key,
              placeholder: "sk-...",
              autocomplete: "off",
              oninput: e => { b.api_key = e.target.value; },
            }), h("span", { class: "hint" }, "Used for this request only, never stored."))
          ),
          h("div", { class: "controls", style: "margin:.4rem 0 0" },
            h("button", { type: "button", class: "primary", disabled: b.busy || !!S.setup, onclick: runByok }, b.busy ? "Running …" : "Run"),
            b.doneMsg && h("span", { class: "hit", style: "font-size:.82rem" }, b.doneMsg),
            b.err && h("span", { class: "error", style: "font-size:.82rem" }, b.err)
          )
        )
      : h("div", { class: "tool-panel" },
          h("textarea", { id: "load", placeholder: "Paste a FEN string or PGN game…" }, S.draft ?? ""),
          h("div", { class: "controls", style: "margin:0" }, h("button", { type: "button", class: "primary", onclick: loadText, disabled: !status.engine }, "Load board"))
        )
  );

  $("#view-home").replaceChildren(
    h("div", { class: "home-hero" },
      h("h1", { class: "hero-title" }, "VeriChess"),
      h("p", { class: "hero-desc" }, "Test whether an LLM judge is actually right, using chess as ground truth."),
      h("p", { class: "stat-line" }, `${D.positions.length} positions · ${R.length} judges · ${totalJudgements.toLocaleString()} judgements`),
      h("div", { class: "try-row" },
        h("span", {}, "Try:"),
        homePresets.map(pr =>
          h("button", {
            type: "button",
            class: `try-chip${S.presetId === pr.presetId ? " active" : ""}`,
            onclick: () => {
              S.game = null;
              openPosition(pr.p, "base", null, pr.r.judge, pr.presetId);
              history.replaceState(null, "", `#home/${pr.p.id}`);
            },
          }, pr.label)
        ),
        h("button", {
          type: "button",
          class: "try-chip",
          onclick: () => {
            S.showcaseIdx = (S.showcaseIdx + 1) % Math.max(1, showcaseList.length);
            const item = showcaseList[S.showcaseIdx];
            if (item) {
              S.game = null;
              openPosition(item.p, "base", null, item.r.judge, null);
              history.replaceState(null, "", `#home/${item.p.id}`);
            }
          },
        }, "Next example →")
      )
    ),
    h("div", { class: "example-wrap" },
      h("div", { class: "io-card" }, leftCol, rightCol)
    ),
    h("div", { class: "ov-folds" }, compareFold, toolsFold)
  );
}

/* ---------- Custom Judge Banner ---------- */
function renderCustomBanner() {
  const bar = $("#custom-banner");
  if (!customJudges.length) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.replaceChildren(
    h("div", { class: "pills" },
      h("strong", {}, "Your judge:"),
      customJudges.map(id => h("span", { class: "pill" }, h("i", { class: "dot", style: `background:${color[id]}` }), labels[id], h("button", { type: "button", title: "Remove", onclick: () => removeCustomJudge(id) }, "×")))
    ),
    h("span", { class: "sub" }, "Shown in every view.")
  );
}

function removeCustomJudge(id) {
  const i = customJudges.indexOf(id);
  if (i >= 0) customJudges.splice(i, 1);
  delete D.judges[id]; delete D.reports[id]; delete D.justify[id]; delete D.colors[id]; delete D.no_answer[id]; delete D.asked[id]; delete labels[id]; delete color[id];
  D.runs = D.runs.filter(r => r.judge !== id);
  if (S.map.judge === id) S.map.judge = "all";
  if (S.spotlightJudge === id) S.spotlightJudge = null;
  if (S.pos) {
    S.results = Object.fromEntries(runsFor(S.pos.id, S.cond).map(r => [r.judge, r]));
    S.spotlightJudge = pickDefaultJudge(S.pos, S.results);
    syncRationaleForSpotlight(true);
  }
  renderCustomBanner();
  route();
}

function mergeCustomJudge(res) {
  const id = res.judge_id;
  if (customJudges.includes(id)) removeCustomJudge(id);
  customJudges.push(id);
  D.judges[id] = res.label; D.reports[id] = res.report; D.justify[id] = res.justify; D.colors[id] = res.color;
  D.no_answer[id] = res.no_answer; D.asked[id] = res.asked; labels[id] = res.label; color[id] = res.color;
  D.runs.push(...res.runs);
  if (S.pos) S.results = Object.fromEntries(runsFor(S.pos.id, S.cond).map(r => [r.judge, r]));
  renderCustomBanner();
}

/* ---------- FAILURE MAP (FOLDED INSIDE LEADERBOARD) ---------- */
const pick = (label, value, options, set) => h("label", {}, label, h("select", { onchange: e => set(e.target.value) }, options.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));

function jumpFromMap(d) {
  tip.hidden = true;
  S.spotlightJudge = d.r.judge;
  S.pending = { cond: d.r.condition, sel: d.c.key, judge: d.r.judge };
  const t = `#home/${d.p.id}`;
  if (location.hash === t) route(); else location.hash = t;
}

function buildFailureMapBlock() {
  const m = S.map, pts = [];
  for (const r of D.runs) {
    const p = byId[r.id];
    if (!p) continue;
    if (r.condition !== m.cond || r.run !== 0 || (m.judge !== "all" && r.judge !== m.judge) || (m.stratum !== "all" && p.stratum !== m.stratum)) continue;
    for (const c of p.candidates) pts.push({ r, p, c, s: r.scores[c.key] });
  }
  pts.sort((a, b) => (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
  const praised = pts.filter(d => d.c.loss >= PRAISE.loss && d.s >= PRAISE.score), missed = pts.filter(d => d.c.loss < MISS.loss && d.s <= MISS.score);
  const W = 820, H = 540, L = 56, R = 16, T = 16, B = 56;
  const x = v => L + 12 + Math.sqrt(v / 100) * (W - L - R - 12), y = v => T + 8 + (1 - v / 100) * (H - T - B - 16);

  const svg = h("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "group" });
  svg.append(h("rect", { x: x(PRAISE.loss), y: T, width: W - R - x(PRAISE.loss), height: y(PRAISE.score) - T, fill: "#fef3c7" }), h("rect", { x: L, y: y(MISS.score), width: x(MISS.loss) - L, height: H - B - y(MISS.score), fill: "#fef3c7" }));
  for (const v of [0, 20, 40, 60, 80, 100]) svg.append(h("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "#e3e0d7" }), h("text", { x: L - 10, y: y(v) + 4, "text-anchor": "end" }, String(v)));
  for (const v of [0, 5, 15, 30, 60, 100]) svg.append(h("text", { x: x(v), y: H - B + 20, "text-anchor": "middle" }, String(v)));
  svg.append(h("text", { x: (L + W - R) / 2, y: H - 10, "text-anchor": "middle" }, "Stockfish 18 win% lost"), h("text", { x: 14, y: H / 2 - 20, "text-anchor": "middle", transform: `rotate(-90 14 ${H / 2 - 20})` }, "Judge score"));
  pts.forEach((d, i) => svg.append(hover(h("circle", { class: "pt", cx: x(d.c.loss) + (((i * 7) % 11) - 5), cy: y(d.s), r: 3.8, fill: color[d.r.judge] || "#174c3c", "fill-opacity": 0.55, onclick: () => jumpFromMap(d) }), `${labels[d.r.judge]}\n${d.c.san}: scored ${d.s}, loses ${d.c.loss.toFixed(1)} win%\nClick to open on Overview`)));
  svg.append(h("text", { class: "strong", x: W - R - 8, y: T + 18, "text-anchor": "end" }, `Praised blunders: ${praised.length}`), h("text", { class: "strong", x: L + 6, y: H - B - 8 }, `Missed best moves: ${missed.length}`));

  const worstP = praised.map(d => ({ ...d, gap: d.s - (100 - d.c.loss) })).sort((a, b) => b.gap - a.gap).slice(0, 6);
  const worstM = missed.map(d => ({ ...d, gap: 100 - d.c.loss - d.s })).sort((a, b) => b.gap - a.gap).slice(0, 6);
  const row = (d, text) => h("li", {}, h("button", { type: "button", onclick: () => jumpFromMap(d) }, h("i", { class: "dot", style: `background:${color[d.r.judge]}` }), h("span", {}, h("strong", {}, d.c.san), ` · ${text}`, h("br"), h("span", { class: "sub", style: "font-size:.82rem" }, `${labels[d.r.judge]} · ${STRATA[d.p.stratum] ?? d.p.stratum}`))));
  const set = k => v => { m[k] = v; renderLeaderboard(); };

  return h("details", {
    id: "failure-map-fold",
    class: "section-fold",
    open: !!S.mapOpen,
    ontoggle: e => { S.mapOpen = e.currentTarget.open; },
  },
    h("summary", {}, `Failure Map — explore all ${pts.length.toLocaleString()} scored moves`),
    h("p", { class: "sub", style: "margin:.35rem 0 .6rem" }, `Each dot plots a judge's 0–100 score against Stockfish 18's win% lost. Top-right = praised blunders; bottom-left = missed best moves. Click any dot to inspect the board.`),
    h("div", { class: "filters" },
      pick("Judge", m.judge, [["all", "All judges"], ...Object.entries(D.judges)], set("judge")),
      pick("Category", m.stratum, [["all", "All categories"], ...Object.keys(STRATA).filter(k => k !== "live").map(s => [s, STRATA[s]])], set("stratum")),
      pick("Prompt", m.cond, Object.entries(COND).filter(([k]) => D.runs.some(r => r.condition === k)), set("cond"))
    ),
    h("div", { class: "legend" }, Object.keys(D.judges).filter(j => pts.some(d => d.r.judge === j)).map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j])), h("span", { class: "sub legend-count" }, `${pts.length.toLocaleString()} moves · ${new Set(pts.map(d => d.p.id)).size} positions`)),
    h("div", { class: "mapgrid" },
      pts.length ? h("div", {}, svg) : h("p", {}, "No judgements match these filters."),
      h("div", {},
        h("h3", { style: "margin-top:0" }, "Praised blunders"),
        worstP.length ? h("ul", { class: "list" }, worstP.map(d => row(d, `loses ${d.c.loss.toFixed(0)}, scored ${d.s}`))) : h("p", { class: "sub" }, "None under these filters."),
        h("h3", {}, "Missed best moves"),
        worstM.length ? h("ul", { class: "list" }, worstM.map(d => row(d, d.c.loss < 0.05 ? `scored ${d.s}` : `loses ${d.c.loss.toFixed(1)}, scored ${d.s}`))) : h("p", { class: "sub" }, "None under these filters."))
    )
  );
}

/* ---------- TAB 2: LEADERBOARD (WITH PLAIN-ENGLISH METRIC GUIDE) ---------- */
const num = (c, f = pct) => (!c ? h("span", { class: "none" }, "—") : h("span", { title: c.lo != null ? `95% interval ${f(c.lo)}–${f(c.hi)}` : null }, f(c.mean), c.lo != null && h("small", { class: "ci" }, `${f(c.lo)}–${f(c.hi)}`)));
const signed = x => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x * 100))} pts`;
const f2 = x => x.toFixed(2);

function frame(W, H, xl, yl, xt, yt, x, y, label) {
  const s = h("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
  yt.forEach(v => s.append(h("line", { x1: 52, x2: W - 16, y1: y(v), y2: y(v), stroke: "#e3e0d7" }), h("text", { x: 44, y: y(v) + 4, "text-anchor": "end" }, pct(v))));
  xt.forEach(([v, t]) => s.append(h("text", { x: x(v), y: H - 34, "text-anchor": "middle" }, t)));
  s.append(h("text", { x: (W + 36) / 2, y: H - 8, "text-anchor": "middle" }, xl), h("text", { x: 52, y: 12 }, yl));
  return s;
}

function renderLeaderboard() {
  const R = Object.entries(D.reports).filter(([, r]) => r);
  const name = j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j]);
  const table = (head, rows) => h("div", { class: "scroll" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, head.map(t => h("th", {}, t)))), h("tbody", {}, rows.map(r => {
    const cls = r[0] && typeof r[0] === "object" && "cls" in r[0] ? r[0].cls : undefined;
    const cells = cls === undefined ? r : r.slice(1);
    return h("tr", { class: cls || null }, cells.map(c => h("td", {}, c)));
  }))));

  const W = 560, H = 330, y = v => 24 + (1 - v) * (H - 24 - 60);
  const gapX = i => 110 + i * 125, gaps = R[0][1].pair_by_gap;
  const g1 = frame(W, H, "True gap between moves (win% points)", "Pairs ordered correctly", gaps.map((b, i) => [i, `${b.gap[0]}–${b.gap[1]}`]), [0, 0.25, 0.5, 0.75, 1], gapX, y, "Pairwise accuracy by blunder severity");
  g1.append(h("line", { x1: 52, x2: W - 16, y1: y(0.5), y2: y(0.5), stroke: "#58635e" }), h("text", { x: W - 16, y: y(0.5) + 16, "text-anchor": "end" }, "coin flip"));
  R.forEach(([j, r], k) => {
    const ps = r.pair_by_gap.map((b, i) => ({ ...b, X: gapX(i) + (k - (R.length - 1) / 2) * 11 })).filter(b => b.mean != null);
    g1.append(h("polyline", { points: ps.map(b => `${b.X},${y(b.mean)}`).join(" "), fill: "none", stroke: color[j], "stroke-width": 2, "stroke-linejoin": "round" }),
      ...ps.map(b => hover(h("circle", { cx: b.X, cy: y(b.mean), r: 6, fill: color[j], stroke: "#fff", "stroke-width": 2 }), `${labels[j]}: ${pct(b.mean)} correct (${b.pairs} pairs)`)));
  });

  const cx = v => 52 + v * (W - 52 - 24);
  const g2 = frame(W, H, "Judge's stated confidence", "Verified accuracy", [0, 0.25, 0.5, 0.75, 1].map(v => [v, pct(v)]), [0, 0.25, 0.5, 0.75, 1], cx, y, "Calibration");
  g2.append(h("line", { x1: cx(0), y1: y(0), x2: cx(1), y2: y(1), stroke: "#58635e" }), h("text", { x: cx(0.32), y: y(0.38), "text-anchor": "end" }, "perfectly calibrated"));
  R.forEach(([j, r]) => r.calibration.forEach(b => g2.append(hover(h("circle", { cx: cx(b.conf), cy: y(b.hit), r: Math.min(16, 4 + Math.sqrt(b.n)), fill: color[j], "fill-opacity": 0.85, stroke: "#fff", "stroke-width": 2 }), `${labels[j]}: stated ${pct(b.conf)}, actual ${pct(b.hit)} (${b.n} judgements)`))));

  const strata = Object.keys(STRATA).filter(k => k !== "live"), legend = () => h("div", { class: "legend" }, R.map(([j]) => name(j)));

  const metricGuide = h("div", { class: "metric-guide" },
    h("div", { class: "mg-card" },
      h("strong", {}, "Good top choice ↑"),
      h("p", {}, "How often the judge's #1 move is within 5 win% of Stockfish 18's best move across 300 boards.")
    ),
    h("div", { class: "mg-card" },
      h("strong", {}, "Pairwise acc. & Kendall τb ↑"),
      h("p", {}, "How well the judge orders all 5 moves from best to worst. Pairwise = % of pairs right; τb runs −1 to +1.")
    ),
    h("div", { class: "mg-card" },
      h("strong", {}, "Mean conf. & Brier ↓"),
      h("p", {}, "Stated confidence vs. true accuracy. Brier score penalises confident mistakes (0 = perfect, lower is better).")
    ),
    h("div", { class: "mg-card" },
      h("strong", {}, "Illegal rationale & No answer ↓"),
      h("p", {}, "Share of replies citing an unplayable move (checked by chess rules), and unparseable replies out of 1,200 queries.")
    )
  );

  $("#view-leaderboard").replaceChildren(
    h("div", { class: `lb${S.showCI ? "" : " hide-ci"}` },
      h("div", { class: "page-head" },
        h("div", {},
          h("h1", {}, "Leaderboard"),
          h("p", { class: "sub" }, `${D.positions.length} positions · Stockfish 18 at 4M nodes per move`, info("Moves are graded by Stockfish 18; moves cited in rationales are checked with python-chess. Intervals are 95% bootstrap intervals."))
        ),
        h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: !!S.showCI, onchange: e => { S.showCI = e.target.checked; renderLeaderboard(); } }), "Show 95% intervals")
      ),
      metricGuide,
      h("div", { class: "card" },
        table([
          "Judge",
          h("span", { title: "Share of positions where the judge's #1 pick loses under 5 win% pts" }, "Good top choice ↑"),
          h("span", { title: "Share of candidate move pairs ordered correctly" }, "Pairwise acc. ↑"),
          h("span", { title: "Rank correlation with Stockfish 18 (−1 to +1)" }, "Kendall τb ↑"),
          h("span", { title: "Judge's average self-reported confidence" }, "Mean conf."),
          h("span", { title: "Calibration error; 0 is perfect, lower is better" }, "Brier ↓"),
          h("span", { title: "Share of replies mentioning at least one illegal move" }, "Illegal rationale ↓"),
          h("span", { title: "Queries that returned no parseable JSON out of total asked" }, "No answer"),
        ], [
          ...R.map(([j, r]) => {
            const jst = D.justify?.[j];
            return [name(j), num(r.hit), num(r.pair), num(r.tau, f2), num(r.confidence), num(r.brier, f2),
              jst ? h("span", { title: `${jst.grounded?.ungrounded ?? 0} illegal moves in total` }, pct1(jst.replies_with_ungrounded_pct), h("small", { class: "ci" }, `${jst.grounded?.ungrounded ?? 0} illegal moves`)) : h("span", { class: "none" }, "—"),
              h("span", {}, `${D.no_answer[j] ?? 0} / ${(D.asked[j] ?? r.n_judgements).toLocaleString()}`)];
          }),
          ...D.baselines.filter(b => !b.nodes || [1, 1000].includes(b.nodes)).map((b, i) => [{ cls: i === 0 ? "first-baseline" : "" }, h("span", { class: "key" }, h("i", { class: "tick" }), b.label), num(b.hit), num(b.pair), num(b.tau, f2), ...Array.from({ length: 4 }, () => h("span", { class: "none" }, "—"))]),
        ])
      ),
      legend(),
      h("div", { class: "two" },
        h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Accuracy by blunder size", info("Share of move pairs a judge orders correctly, grouped by how far apart Stockfish puts the two moves.")), g1),
        h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Calibration", info("Stated confidence against actual accuracy. Dots below the diagonal are overconfident; dot size = number of judgements.")), g2)
      ),
      h("details", { class: "section-fold" }, h("summary", {}, "Rationale checks"),
        h("p", { class: "sub", style: "margin:.4rem 0" }, "Each move cited in a rationale is checked with python-chess."),
        table(["Judge", "Replies", "Moves cited / reply", "Ungrounded moves", "Replies with illegal move", "Names its pick", "Leads with its pick", "Rank conflict"],
          R.map(([j]) => { const s = D.justify?.[j]; if (!s) return [name(j), ...Array.from({ length: 7 }, () => h("span", { class: "none" }, "—"))]; return [name(j), String(s.with_text), String(s.mentions_per_reply), pct1(s.ungrounded_mentions_pct), h("strong", {}, pct1(s.replies_with_ungrounded_pct)), pct1(s.names_top_choice_pct), pct1(s.opens_with_top_choice_pct), pct1(s.score_ranking_contradiction_pct)]; }))
      ),
      h("details", { class: "section-fold" }, h("summary", {}, "Perturbations vs. reruns (100 positions)"),
        h("p", { class: "sub", style: "margin:.4rem 0" }, "How often the top pick changes. Identical reruns already change it due to sampling noise, so compare each perturbation with the first column."),
        table(["Judge", "Identical rerun", "Reverse order", "UCI notation", "Colours swapped", "Early-listing gain"],
          R.map(([j, r]) => [name(j), num(r.rerun?.top_changed), ...["reverse", "uci", "mirror"].map(c => num(r.conditions?.[c]?.top_changed)), num(r.early_gain, v => `${v > 0 ? "+" : ""}${v.toFixed(1)}`)]))
      ),
      h("details", { class: "section-fold" }, h("summary", {}, "Board probes, engine lines, categories"),
        table(["Judge", "Board probe perfect", "Good top pick (if perfect)", "Standard (subset)", "+ Continuation", "Gain"],
          R.map(([j, r]) => [name(j), num(r.probe?.perfect), r.probe?.hit_if_perfect ? num(r.probe.hit_if_perfect) : h("span", { class: "none" }, "—"), num(r.conditions?.pv?.base_hit), num(r.conditions?.pv?.hit), num(r.conditions?.pv?.hit_change, signed)])),
        h("h3", {}, "Good top choice by category", info("50 positions per category; a smaller number is shown where some replies had no answer.")),
        table(["Judge", ...strata.map(s => STRATA[s])], R.map(([j, r]) => [name(j), ...strata.map(s => (r.strata?.[s] ? h("span", {}, pct(r.strata[s].hit.mean), r.strata[s].n < 50 && h("small", {}, `n = ${r.strata[s].n}`)) : num(null)))]))
      ),
      D.reference && h("details", { class: "section-fold" }, h("summary", {}, "Oracle stability"),
        h("p", { class: "sub", style: "margin:.4rem 0" }, `Stockfish 18 at 4M nodes against 16M nodes and colour-swapped boards. ${D.reference.stable} of ${D.reference.n} positions keep every verdict.`),
        table(["Comparison", "Mean win% shift", "Verdict preserved", "Pair order preserved", "Best move still good"], [["deeper", "16M nodes"], ["mirror", "Colours swapped"]].map(([k, t]) => [t, num(D.reference[k].shift, x => x.toFixed(1)), num(D.reference[k].band), num(D.reference[k].pairs), num(D.reference[k].best)]))
      ),
      buildFailureMapBlock()
    )
  );
}

/* ---------- TAB 3: EVALUATE & API ---------- */
async function loadSampleTrace(autoRun = false) {
  S.upload.err = null; S.upload.busy = true; renderEvaluate();
  try {
    const text = await api("/api/template/trace?n=30");
    S.upload.label = "Sample judge"; S.upload.jsonl = text; S.upload.busy = false;
    if (autoRun) await runTraceUpload(); else renderEvaluate();
  } catch (e) { S.upload.busy = false; S.upload.err = e.message; renderEvaluate(); }
}

async function runTraceUpload() {
  S.upload.err = null;
  if (!S.upload.jsonl.trim()) { S.upload.err = "Paste or drop a JSONL trace first, or load the sample."; return renderEvaluate(); }
  S.upload.busy = true; renderEvaluate();
  try {
    const res = await api("/api/verify/trace", { label: S.upload.label.trim() || "Custom Judge", color: S.upload.color, jsonl: S.upload.jsonl });
    S.upload.last = res; S.upload.busy = false; mergeCustomJudge(res); renderEvaluate();
  } catch (e) { S.upload.busy = false; S.upload.err = e.message; renderEvaluate(); }
}

function codeTabs(tabs) {
  const cur = tabs.find(t => t[0] === S.apiTab) ?? tabs[0];
  const btn = h("button", { type: "button", class: "copy", onclick: () => { navigator.clipboard?.writeText(cur[1]); btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1200); } }, "Copy");
  return h("div", { class: "card code-tabs" },
    h("div", { class: "code-tabs-bar", role: "tablist" },
      tabs.map(([t]) => h("button", { type: "button", role: "tab", "aria-selected": String(t === cur[0]), class: t === cur[0] ? "on" : "", onclick: () => { S.apiTab = t; renderEvaluate(); } }, t)),
      btn
    ),
    h("pre", {}, h("code", {}, cur[1]))
  );
}

function renderEvaluate() {
  const u = S.upload, base = location.origin;
  const dz = h("div", {
    class: "dropzone",
    ondragover: e => { e.preventDefault(); dz.classList.add("over"); },
    ondragleave: () => dz.classList.remove("over"),
    ondrop: async e => { e.preventDefault(); dz.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) { u.jsonl = await f.text(); u.label = f.name.replace(/\.jsonl$/i, ""); renderEvaluate(); } },
  }, h("span", {}, "Drop a .jsonl file here, or"),
    h("label", { class: "file-btn" }, "Choose file",
      h("input", { type: "file", accept: ".jsonl,.txt,.json", onchange: async e => { const f = e.target.files?.[0]; if (f) { u.jsonl = await f.text(); u.label = f.name.replace(/\.jsonl$/i, ""); renderEvaluate(); } } })));

  let summaryCard = null;
  if (u.last) {
    const r = u.last.report, j = u.last.justify;
    summaryCard = h("div", { class: "card", style: "margin-bottom:0" },
      h("h3", { style: "margin-top:0" }, `${u.last.label} · ${u.last.matched_records} positions`),
      h("div", { class: "kpi-grid", style: "margin:.55rem 0" },
        h("div", { class: "kpi" }, h("strong", {}, pct(r.hit?.mean)), h("span", {}, "Good top choice")),
        h("div", { class: "kpi" }, h("strong", {}, pct(r.pair?.mean)), h("span", {}, "Pairwise accuracy")),
        h("div", { class: "kpi" }, h("strong", {}, r.brier?.mean != null ? r.brier.mean.toFixed(2) : "—"), h("span", {}, "Brier score ↓")),
        h("div", { class: "kpi" }, h("strong", {}, pct1(j.replies_with_ungrounded_pct)), h("span", {}, "Replies with illegal moves"))
      ),
      h("div", { class: "controls", style: "margin:0" },
        h("button", { type: "button", class: "primary", onclick: () => { location.hash = "leaderboard"; } }, "Leaderboard"),
        h("button", { type: "button", onclick: () => { S.map.judge = u.last.judge_id; S.mapOpen = true; location.hash = "map"; } }, "Failure Map"),
        h("button", { type: "button", onclick: () => { S.spotlightJudge = u.last.judge_id; location.hash = `home/${u.last.runs[0]?.id || D.positions[0].id}`; } }, "Inspect board")
      )
    );
  }

  $("#view-evaluate").replaceChildren(
    h("h1", {}, "Evaluate & API"),
    h("p", { class: "sub" }, "Upload a JSONL trace to compare your judge with the five judges, or call the API."),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Upload a trace", info("One JSON object per line with the position id, scores A–E, ranking, confidence and rationale, as in the box below. Your judge then appears in every view.")),
      h("div", { class: "label-row" },
        h("label", {}, "Label", h("input", { type: "text", value: u.label, oninput: e => { u.label = e.target.value; } })),
        h("label", { class: "swatch" }, "Colour", h("input", { type: "color", value: u.color, oninput: e => { u.color = e.target.value; } }))
      ),
      dz,
      h("textarea", { style: "width:100%;min-height:135px;font-family:'JetBrains Mono',monospace;font-size:.81rem", placeholder: '{"id":"pz_...","condition":"base","run":0,"scores":{"A":90,"B":40,"C":20,"D":10,"E":5},"ranking":["A","B","C","D","E"],"confidence":85,"justification":"..."}', oninput: e => { u.jsonl = e.target.value; } }, u.jsonl),
      h("div", { class: "controls", style: "margin-bottom:0" },
        h("button", { type: "button", class: "primary", disabled: u.busy, onclick: runTraceUpload }, u.busy ? "Checking …" : "Compare"),
        h("button", { type: "button", disabled: u.busy, onclick: () => loadSampleTrace(true) }, "Load sample (30 positions)"),
        u.err && h("span", { class: "error" }, u.err)
      ),
      summaryCard
    ),
    h("div", { class: "card-head", style: "margin-top:1.4rem" },
      h("h2", {}, "API"),
      h("a", { href: "/docs", target: "_blank", rel: "noopener" }, "API docs ↗")
    ),
    codeTabs([
      ["curl: rationale", `curl -sX POST "${base}/api/verify/rationale" \\\n  -H "Content-Type: application/json" \\\n  -d '{"fen":"6k1/3R2pp/p4p2/1p2p3/4P3/1P3P2/P1r3PP/3Q2K1 w - - 0 36","justification":"Qxe5+ wins after 36...Kh6."}'`],
      ["curl: position", `curl -sX POST "${base}/api/verify/position" \\\n  -H "Content-Type: application/json" \\\n  -d '{"fen":"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3","uci":"f1b5"}'`],
      ["Python & CLI", `pip install -e .\nverichess verify-trace data/runs/v1_gemini-3.6-flash.jsonl\n\nfrom verichess import VeriChessClient\nvc = VeriChessClient("${base}")\nprint(vc.report()["justify"])`],
      ["MCP", `{\n  "mcpServers": {\n    "verichess": {\n      "command": "verichess",\n      "args": ["mcp", "--api", "${base}"]\n    }\n  }\n}`]
    ])
  );
}

/* ---------- ROUTING & BOOT ---------- */
function route() {
  const [rawView, id] = location.hash.slice(1).split("/");
  const alias = {
    overview: "home",
    verify: "home",
    position: "home",
    report: "leaderboard",
    reliability: "leaderboard",
    map: "leaderboard",
    upload: "evaluate",
    custom: "evaluate",
    api: "evaluate",
  };
  if (rawView === "map") S.mapOpen = true;
  const mapped = alias[rawView] || rawView;
  const valid = ["home", "leaderboard", "evaluate"];
  const view = valid.includes(mapped) ? mapped : "home";
  for (const s of valid) $(`#view-${s}`).hidden = s !== view;
  document.querySelectorAll(".nav-links a").forEach(a =>
    a.dataset.view === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")
  );
  if (view === "leaderboard") {
    renderLeaderboard();
    if (rawView === "map") {
      setTimeout(() => $("#failure-map-fold")?.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
      return;
    }
  } else if (view === "evaluate") {
    renderEvaluate();
  } else {
    const q = S.pending; S.pending = null;
    if (id && byId[id] && (S.pos?.id !== id || q || S.setup)) {
      S.game = null;
      openPosition(byId[id], q?.cond ?? "base", q?.sel ?? null, q?.judge ?? S.spotlightJudge, null);
    } else {
      renderHome();
    }
  }
  window.scrollTo(0, 0);
}

try {
  D = await api("/api/data");
  status = await api("/api/status").catch(() => status);
  byId = Object.fromEntries(D.positions.map(p => [p.id, p]));
  labels = { ...status.live_judges, ...D.judges };
  color = { ...D.colors };
  showcaseList = buildShowcaseList();
  homePresets = buildHomePresets();
  if (D.note) { $("#note").textContent = D.note; $("#note").hidden = false; }
  if (homePresets.length) {
    openPosition(homePresets[0].p, "base", null, homePresets[0].r.judge, homePresets[0].presetId);
  } else {
    const first = showcaseList[0];
    openPosition(first?.p ?? D.positions[0], "base", null, first?.r?.judge ?? "gemini-3.6-flash", null);
  }
  addEventListener("hashchange", route);
  route();
} catch (e) {
  $("main").replaceChildren(h("p", { class: "error" }, `Could not load VeriChess data: ${e.message}`));
}

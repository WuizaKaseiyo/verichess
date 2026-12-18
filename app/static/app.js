// VeriChess front end — original chess-editorial visual identity + 4D verification workbench.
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

const S = {
  showcaseIdx: 0,
  homeQuery: "",
  homeErr: null,
  homeDemo: {
    presetId: null,
    entry: null,
    pickKey: null,
    confidence: 100,
    rationale: "",
    editing: false,
    edited: false,
    busy: false,
    liveCheck: null,
    err: null,
  },
  pos: null,
  results: {},
  cond: "base",
  sel: null,
  flip: null,
  from: null,
  legal: null,
  busy: null,
  errors: {},
  game: null,
  setup: null,
  msg: null,
  spotlightJudge: null,
  activeTool: null, // null | 'fen' | 'rationale' | 'byok'
  rationaleInput: "",
  rationaleRes: null,
  rationaleErr: null,
  byok: {
    provider: "openai",
    base_url: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    api_key: "",
    effort: "default",
    busy: false,
    err: null,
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
// Small (i) marker: explanations live in a hover/focus tooltip instead of on-page prose.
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

function miniBoardEl(p, showArrow = true) {
  const pieces = parseFen(p.fen);
  const flip = p.turn === "black";
  const files = flip ? "hgfedcba" : "abcdefgh";
  const ranks = flip ? "12345678" : "87654321";
  const el = h("div", { class: "board mini" });
  [...ranks].forEach(r =>
    [...files].forEach(f => {
      const q = f + r;
      const dark = ("abcdefgh".indexOf(f) + +r) % 2 === 1;
      const pc = pieces[q];
      el.append(h("div", { class: `sq${dark ? " dark" : ""}` }, pc && h("img", { src: `/pieces/${pc}.svg`, alt: "" })));
    })
  );
  const best = showArrow ? p.candidates.find(c => c.uci === p.best) : null;
  if (best) {
    const at = q => [files.indexOf(q[0]) + 0.5, ranks.indexOf(q[1]) + 0.5];
    const [x1, y1] = at(best.uci), [x2, y2] = at(best.uci.slice(2));
    const a = Math.atan2(y2 - y1, x2 - x1);
    const tx = x2 - 0.12 * Math.cos(a), ty = y2 - 0.12 * Math.sin(a), w = 0.22;
    const bx = tx - 0.4 * Math.cos(a), by = ty - 0.4 * Math.sin(a);
    el.append(
      h("svg", { viewBox: "0 0 8 8", "aria-hidden": "true" },
        h("g", { opacity: 0.9 },
          h("line", { x1, y1, x2: bx, y2: by, stroke: "#18201d", "stroke-width": 0.16 }),
          h("polygon", { points: `${tx},${ty} ${bx - w * Math.sin(a)},${by + w * Math.cos(a)} ${bx + w * Math.sin(a)},${by - w * Math.cos(a)}`, fill: "#18201d" })
        )
      )
    );
  }
  return el;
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
    out.push(hover(h("span", { class: "unplayable" }, text.slice(from, to)), "Illegal move caught by python-chess symbolic rules."));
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

/* ---------- OVERVIEW / HOME VIEW (Original Asymmetric Editorial Layout) ---------- */
async function runHomeJump() {
  const q = S.homeQuery.trim();
  S.homeErr = null;
  if (!q) { location.hash = "verify"; return; }
  if (byId[q]) { S.spotlightJudge = null; location.hash = `verify/${q}`; return; }
  if (/^[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}/.test(q)) {
    location.hash = "verify";
    S.draft = q;
    try { await setup(q); } catch (e) { S.homeErr = e.message; location.hash = "home"; renderHome(); }
    return;
  }
  const ql = q.toLowerCase();
  const cat = Object.keys(STRATA).find(k => k !== "live" && (k.includes(ql) || STRATA[k].toLowerCase().includes(ql)));
  if (cat) { S.map.stratum = cat; S.map.judge = "all"; location.hash = "map"; return; }
  const jid = Object.keys(D.judges).find(k => k.toLowerCase().includes(ql) || D.judges[k].toLowerCase().includes(ql));
  if (jid) { S.map.judge = jid; S.map.stratum = "all"; location.hash = "map"; return; }
  const match = D.runs.find(r => r.condition === "base" && r.run === 0 && (r.justification || "").toLowerCase().includes(ql));
  if (match) { S.spotlightJudge = match.judge; location.hash = `verify/${match.id}`; return; }
  S.homeErr = `No match for "${q}". Try a FEN, position ID (pz_Nb2Ao), judge name, or category (sacrifice).`;
  renderHome();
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

function loadHomeDemo(entry, presetId = null, autoCheck = true) {
  if (!entry) return;
  S.homeDemo = {
    presetId,
    entry,
    pickKey: entry.r.ranking[0],
    confidence: Math.round(entry.r.confidence ?? 0),
    rationale: entry.r.justification || "",
    expanded: false,
    editing: false,
    edited: false,
    busy: false,
    liveCheck: null,
    err: null,
  };
  if (autoCheck && S.homeDemo.rationale.trim()) {
    api("/api/verify/rationale", { fen: entry.p.fen, justification: S.homeDemo.rationale.trim() })
      .then(res => {
        if (S.homeDemo.entry === entry && !S.homeDemo.edited) {
          S.homeDemo.liveCheck = res;
          if (!$("#view-home").hidden) renderHome();
        }
      })
      .catch(() => {});
  }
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

async function runHomeVerify() {
  const hd = S.homeDemo;
  if (!hd.entry) return;
  const text = (hd.rationale || "").trim();
  hd.err = null;
  if (!text) {
    hd.err = "Enter a rationale containing chess moves to verify.";
    return renderHome();
  }
  hd.busy = true;
  renderHome();
  try {
    hd.liveCheck = await api("/api/verify/rationale", { fen: hd.entry.p.fen, justification: text });
    hd.editing = false;
    hd.expanded = true;
  } catch (e) {
    hd.err = e.message;
  } finally {
    hd.busy = false;
    renderHome();
  }
}

function renderHome() {
  const hd = S.homeDemo;
  if (!hd.entry && homePresets.length) loadHomeDemo(homePresets[0], homePresets[0].presetId);
  const sc = hd.entry;
  const totalJudgements = Object.values(D.asked).reduce((a, b) => a + b, 0);
  const R = Object.entries(D.reports).filter(([, r]) => r);
  const verdictLabel = loss => (loss < 5 ? ["Good", "good"] : loss < 10 ? ["Inaccuracy", "warn"] : loss < 15 ? ["Mistake", "warn"] : ["Blunder", "bad"]);

  let exampleBlock = null;
  if (sc) {
    const p = sc.p;
    const r = sc.r;
    const best = p.candidates.find(c => c.uci === p.best);
    const activePick = cand(p, hd.pickKey) || sc.top;
    const isGoodPick = activePick.loss < HIT;
    const [pickWord, fillCls] = verdictLabel(activePick.loss);
    const contra = findContradiction(r, p);
    const confVal = Math.max(0, Math.min(100, Number(hd.confidence) || 0));
    const judgeScore = Math.max(0, Math.min(100, Math.round(r.scores?.[activePick.key] ?? 0)));
    const truthScore = Math.max(0, Math.min(100, Math.round(100 - activePick.loss)));

    const rawText = (hd.rationale || "").trim();
    const mentions = hd.liveCheck
      ? hd.liveCheck.mentions
      : (!hd.edited ? (r.unplayable || []).map(([a, b]) => ({ start: a, end: b, status: "ungrounded" })) : []);
    const badMoves = [...new Set(mentions.filter(m => m.status === "ungrounded").map(m => rawText.slice(m.start, m.end)))];
    const win = hd.expanded ? { start: 0, end: rawText.length } : buildExcerptWindow(rawText, mentions);
    const snippetNodes = renderTokenRange(rawText, mentions, win.start, win.end);
    const passAll = isGoodPick && !badMoves.length && !contra;
    const shortJudge = (labels[r.judge] ?? r.judge).replace(/\s*\(high\)$/i, "");

    exampleBlock = h("div", { class: "example-wrap" },
      h("div", { class: "example-bar" },
        h("strong", {}, "Live Example"),
        h("button", {
          type: "button",
          onclick: () => {
            S.showcaseIdx = (S.showcaseIdx + 1) % Math.max(1, showcaseList.length);
            loadHomeDemo(showcaseList[S.showcaseIdx], null);
            renderHome();
          },
        }, "Next example →")
      ),
      h("div", { class: "io-card" },
        // Left: Minimal Input column
        h("div", { class: "io-col io-col-in" },
          h("div", { class: "io-kicker" },
            h("span", {}, "Judge input"),
            h("span", { style: "font-weight:400;color:var(--dim)" }, `${STRATA[p.stratum] ?? p.stratum} · ${p.id}`)
          ),
          h("div", { class: "io-board-row" },
            miniBoardEl(p, false),
            h("div", {},
              h("div", { style: "font-weight:650;font-size:.92rem;line-height:1.3" }, shortJudge),
              h("div", { style: "font-size:.82rem;color:var(--muted);margin:.15rem 0 .45rem" },
                "Picked ", h("code", {}, activePick.san), " (1 of 5)"
              ),
              h("div", { class: "io-cands" },
                p.candidates.map(c =>
                  h("button", {
                    type: "button",
                    class: `io-cand-pill${c.key === activePick.key ? " picked" : ""}`,
                    title: `Test picking ${c.san}`,
                    onclick: () => { hd.pickKey = c.key; renderHome(); },
                  }, `${c.san}${c.key === activePick.key ? " ★" : ""}`)
                )
              )
            )
          ),
          h("div", { class: "io-foot" },
            h("span", { class: "hint" }, "Click any of the 5 moves to test how the verdict changes.")
          )
        ),

        // Right: Visual 2-bar Ground-Truth Check + 1-line excerpt
        h("div", { class: "io-col" },
          h("div", { class: "io-kicker" },
            h("span", {}, "Ground-truth check"),
            passAll
              ? h("span", { class: "stamp green" }, "Pass")
              : h("span", { class: "stamp red" }, "Fail")
          ),

          h("div", { class: "meter-list" },
            h("div", { class: "meter-row" },
              h("div", { class: "meter-head" },
                h("strong", {}, shortJudge),
                h("span", {},
                  h("span", { class: "mval" }, `${judgeScore} / 100`),
                  h("span", { class: "mmeta" }, `· ${confVal}% sure`)
                )
              ),
              h("div", { class: "meter-track" }, h("i", { class: "meter-fill judge", style: `width:${Math.max(3, judgeScore)}%` }))
            ),
            h("div", { class: "meter-row" },
              h("div", { class: "meter-head" },
                h("strong", {}, "Stockfish 18 (truth)"),
                h("span", {},
                  h("span", { class: `mval ${isGoodPick ? "hit" : "miss"}` }, `${truthScore} / 100`),
                  h("span", { class: "mmeta" }, isGoodPick ? `· ${pickWord}` : `· ${pickWord}, best is ${best?.san}`)
                )
              ),
              h("div", { class: "meter-track" }, h("i", { class: `meter-fill ${fillCls}`, style: `width:${Math.max(3, truthScore)}%` }))
            )
          ),

          h("div", { class: `io-snippet-wrap${badMoves.length || contra ? " has-bad" : passAll ? " is-good" : ""}` },
            h("div", { class: "io-snippet-meta" },
              contra
                ? h("span", { class: "miss", style: "font-weight:600" }, `Self-contradiction: ranks ${contra.a} (${contra.sa}) above ${contra.b} (${contra.sb})`)
                : badMoves.length
                  ? h("span", { class: "miss", style: "font-weight:600" }, `Illegal move in rationale: ${badMoves.join(", ")}`)
                  : h("span", { style: "color:var(--muted);font-weight:500" }, "Rationale excerpt · all cited moves legal"),
              h("span", { class: "io-snippet-actions" },
                !hd.editing && h("button", { type: "button", onclick: () => { hd.expanded = !hd.expanded; renderHome(); } }, hd.expanded ? "Less ▴" : "Full reply ▾"),
                h("button", { type: "button", onclick: () => { hd.editing = !hd.editing; renderHome(); } }, hd.editing ? "Cancel" : "Edit")
              )
            ),
            hd.editing
              ? h("div", {},
                  h("textarea", {
                    class: "io-edit-area",
                    value: hd.rationale,
                    oninput: e => { hd.rationale = e.target.value; hd.edited = true; hd.liveCheck = null; },
                  }, hd.rationale),
                  h("div", { style: "display:flex;gap:.5rem;align-items:center;margin-top:.35rem" },
                    h("button", { class: "primary", style: "font-size:.78rem;padding:.28rem .72rem", disabled: hd.busy, onclick: runHomeVerify }, hd.busy ? "Checking…" : "Check"),
                    hd.err && h("span", { class: "error", style: "font-size:.76rem" }, hd.err)
                  )
                )
              : h("div", {}, ...snippetNodes)
          ),

          h("div", { class: "io-foot" },
            h("a", { href: `#verify/${p.id}`, style: "font-weight:600", onclick: () => { S.spotlightJudge = r.judge; } }, "Compare all 5 judges →"),
            h("a", {
              href: `#verify/${p.id}`,
              style: "color:var(--muted)",
              onclick: () => {
                openPosition(p, "base");
                S.activeTool = "byok";
                location.hash = `verify/${p.id}`;
                renderPosition();
              },
            }, "Test your own model →")
          )
        )
      )
    );
  }

  $("#view-home").replaceChildren(
    h("div", { class: "home-hero" },
      h("h1", { class: "hero-title" }, "VeriChess"),
      h("p", { class: "hero-desc" }, "Test whether an LLM judge is actually right, using chess as ground truth."),
      h("p", { class: "stat-line" },
        `${D.positions.length} positions · ${R.length} judges · ${totalJudgements.toLocaleString()} judgements`
      ),
      h("form", { class: "search-bar", onsubmit: e => { e.preventDefault(); runHomeJump(); } },
        h("input", {
          type: "text",
          value: S.homeQuery,
          "aria-label": "Search",
          placeholder: "Paste a FEN, position ID, judge, or category",
          oninput: e => { S.homeQuery = e.target.value; },
        }),
        h("button", { type: "submit", class: "primary" }, "Open")
      ),
      S.homeErr && h("p", { class: "error", style: "font-size:.82rem;margin:-.2rem 0 .6rem" }, S.homeErr),
      h("div", { class: "try-row" },
        h("span", {}, "Try:"),
        homePresets.map(pr =>
          h("button", {
            type: "button",
            class: `try-chip${hd.presetId === pr.presetId ? " active" : ""}`,
            onclick: () => { loadHomeDemo(pr, pr.presetId); renderHome(); },
          }, pr.label)
        )
      )
    ),

    exampleBlock,

    h("div", { class: "home-split" },
      h("div", { class: "card", style: "margin:0" },
        h("div", { class: "card-head" },
          h("h2", {}, "Judges"),
          h("a", { href: "#leaderboard" }, "Leaderboard →")
        ),
        h("div", { class: "scroll" },
          h("table", { class: "data clickable" },
            h("thead", {}, h("tr", {}, h("th", {}, "Judge"), h("th", {}, "Good pick"), h("th", {}, "Confidence"), h("th", {}, "Illegal moves"))),
            h("tbody", {}, R.map(([j, r]) => {
              const jst = D.justify?.[j];
              const hitPct = Math.round((r.hit?.mean ?? 0) * 100);
              return h("tr", {
                title: "Open this judge in the Failure Map",
                onclick: () => { S.map.judge = j; S.map.stratum = "all"; location.hash = "map"; },
              },
                h("td", {}, h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j])),
                h("td", {}, h("div", { class: "mini-bar-wrap" }, h("strong", { style: "min-width:36px" }, `${hitPct}%`), h("div", { class: "mini-bar" }, h("i", { style: `width:${hitPct}%;background:${color[j]}` })))),
                h("td", {}, pct(r.confidence?.mean)),
                h("td", {}, jst ? pct1(jst.replies_with_ungrounded_pct) : "—")
              );
            }))
          )
        )
      ),
      h("div", { class: "card", style: "margin:0" },
        h("div", { class: "card-head" },
          h("h2", {}, "Categories", info("50 positions per category, half with White to move and half with Black. Click one to open it in the Failure Map.")),
        ),
        h("div", { class: "cat-pills" },
          Object.keys(STRATA).filter(k => k !== "live").map(k =>
            h("button", { class: "cat-pill", onclick: () => { S.map.stratum = k; S.map.judge = "all"; location.hash = "map"; } }, STRATA[k])
          )
        ),
        h("p", { class: "card-foot" },
          h("a", { href: "#evaluate", onclick: e => { e.preventDefault(); location.hash = "evaluate"; loadSampleTrace(true); } }, "Try a 30-position sample trace →")
        )
      )
    )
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
      customJudges.map(id => h("span", { class: "pill" }, h("i", { class: "dot", style: `background:${color[id]}` }), labels[id], h("button", { title: "Remove", onclick: () => removeCustomJudge(id) }, "×")))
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
  if (S.pos) S.results = Object.fromEntries(runsFor(S.pos.id, S.cond).map(r => [r.judge, r]));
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

/* ---------- VERIFY BOARD VIEW ---------- */
function openPosition(p, cond = "base", sel = null) {
  Object.assign(S, { pos: p, cond, flip: p.turn === "black", from: null, legal: null, setup: null, msg: null, errors: {}, busy: null, rationaleRes: null, rationaleErr: null });
  S.results = Object.fromEntries(runsFor(p.id, cond).map(r => [r.judge, r]));
  S.sel = sel ?? p.candidates.find(c => c.uci === p.best).key;
  renderPosition();
}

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
  if (!status.engine) { S.msg = "Live Stockfish is disabled on this server."; return renderPosition(); }
  if (p?.[0] === turn) {
    S.from = S.from === q && !drag ? null : q;
    if (!S.legal) { try { S.legal = (await api("/api/position", { fen })).legal; } catch (e) { S.msg = e.message; } }
    if (drag) { document.querySelectorAll(".sq").forEach(el => el.classList.toggle("target", S.legal?.some(m => m.uci.startsWith(S.from + el.dataset.sq)))); return; }
    return renderPosition();
  }
  if (!S.from) return;
  const m = S.legal?.filter(x => x.uci.startsWith(S.from + q));
  S.from = null;
  if (!m?.length) return renderPosition();
  playMove(fen, m.find(x => x.uci.endsWith("q")) ?? m[0]);
}

async function playMove(fen, m) {
  S.busy = `Stockfish 18 is scoring ${m.san} and alternatives`; S.msg = null; renderPosition();
  try {
    const p = await api("/api/verify/position", { fen, uci: m.uci });
    const game = S.game;
    openPosition(p, "base", p.candidates.find(c => c.uci === m.uci).key);
    S.game = game; S.activeTool = "byok";
    history.replaceState(null, "", "#verify");
    renderPosition();
  } catch (e) { S.busy = null; S.msg = e.message; renderPosition(); }
}

async function runByok() {
  const b = S.byok; b.err = null;
  if (!b.api_key.trim()) { b.err = "Enter an API key (kept in browser memory only; never saved)."; return renderPosition(); }
  if (!b.model.trim()) { b.err = "Enter a model ID (e.g. openai/gpt-4o-mini)."; return renderPosition(); }
  b.busy = true; renderPosition();
  try {
    const res = await api("/api/verify/live", { position_id: S.pos.id, provider: b.provider, base_url: b.base_url, model: b.model.trim(), api_key: b.api_key.trim(), condition: S.cond, effort: b.effort });
    const v = res.verdict, jid = v.judge;
    labels[jid] = `Live: ${b.model.trim()}`; color[jid] = "#7c3aed"; S.results[jid] = v; S.spotlightJudge = jid;
    b.busy = false; renderPosition();
  } catch (e) { b.busy = false; b.err = e.message; renderPosition(); }
}

async function runRationaleCheck() {
  S.rationaleErr = null; S.rationaleRes = null;
  const text = S.rationaleInput.trim();
  if (!text) { S.rationaleErr = "Paste a chess explanation containing move mentions to verify."; return renderPosition(); }
  try {
    const fen = S.setup?.fen ?? S.pos.fen;
    S.rationaleRes = await api("/api/verify/rationale", { fen, justification: text });
    renderPosition();
  } catch (e) { S.rationaleErr = e.message; renderPosition(); }
}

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
    renderPosition();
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

function renderActiveToolPanel() {
  if (!S.activeTool) return null;
  if (S.activeTool === "fen") {
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Custom FEN / PGN", info("Paste a FEN or PGN, load it, then drag a piece. Stockfish 18 scores the move.")),
      h("textarea", { id: "load", placeholder: "Paste FEN or PGN…" }, S.draft ?? ""),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", onclick: loadText, disabled: !status.engine }, "Load"))
    );
  }
  if (S.activeTool === "rationale") {
    const r = S.rationaleRes;
    let resEl = null;
    if (r) {
      const text = S.rationaleInput.trim(), sorted = [...r.mentions].sort((a, b) => a.start - b.start), pieces = [];
      let at = 0;
      for (const m of sorted) {
        if (m.start < at) continue;
        if (m.start > at) pieces.push(text.slice(at, m.start));
        const cls = m.status === "ungrounded" ? "unplayable" : m.status === "denied" ? "tok-denied" : "tok-grounded";
        pieces.push(hover(h("span", { class: cls }, text.slice(m.start, m.end)), `Status: ${m.status}`));
        at = m.end;
      }
      pieces.push(text.slice(at));
      resEl = h("div", { class: "card", style: "margin:.65rem 0 0" },
        h("div", { style: "margin-bottom:.35rem" },
          h("strong", {}, `${r.total_mentions} moves checked `),
          r.ungrounded_count ? h("span", { class: "badge bad" }, `${r.ungrounded_count} illegal`) : h("span", { class: "badge ok" }, "All moves legal"),
        ),
        h("p", { style: "margin:0" }, ...pieces)
      );
    }
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Check a rationale", info("python-chess checks whether every move cited in the text can be played from this board. Green = legal, red dotted = illegal.")),
      h("textarea", { placeholder: "e.g. 36. Qxe5+ checks the king and after 36...Kh6 White wins…", oninput: e => { S.rationaleInput = e.target.value; } }, S.rationaleInput),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", onclick: runRationaleCheck }, "Check"), S.rationaleErr && h("span", { class: "error" }, S.rationaleErr)),
      resEl
    );
  }
  if (S.activeTool === "byok") {
    const b = S.byok;
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Test a model on this position"),
      h("div", { class: "form-grid" },
        h("label", {}, "Provider", h("select", { onchange: e => { b.provider = e.target.value; if (b.provider === "anthropic") b.model = "claude-sonnet-4-5"; renderPosition(); } },
          h("option", { value: "openai", selected: b.provider === "openai" }, "OpenRouter / OpenAI"),
          h("option", { value: "anthropic", selected: b.provider === "anthropic" }, "Anthropic")
        )),
        b.provider === "openai" && h("label", {}, "Base URL", h("input", { type: "url", value: b.base_url, oninput: e => { b.base_url = e.target.value; } })),
        h("label", {}, "Model ID", h("input", { type: "text", value: b.model, placeholder: "openai/gpt-4o-mini", oninput: e => { b.model = e.target.value; } })),
        h("label", {}, "API key", h("input", { type: "password", value: b.api_key, placeholder: "sk-...", autocomplete: "off", oninput: e => { b.api_key = e.target.value; } }), h("span", { class: "hint" }, "Used for this request only, never stored."))
      ),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", disabled: b.busy, onclick: runByok }, b.busy ? "Running …" : "Run"), b.err && h("span", { class: "error" }, b.err))
    );
  }
  return null;
}

function renderPosition() {
  const root = $("#view-verify"), p = S.pos, live = p.stratum === "live";
  const allJudges = Object.keys({ ...D.judges, ...S.results });
  const js = [...allJudges].sort((a, b) => {
    if (a === S.spotlightJudge) return -1;
    if (b === S.spotlightJudge) return 1;
    const ra = S.results[a], rb = S.results[b];
    const sa = ra && ra !== "waiting" ? (cand(p, ra.ranking[0]).loss + ((ra.unplayable?.length || 0) ? 40 : 0)) : -1;
    const sb = rb && rb !== "waiting" ? (cand(p, rb.ranking[0]).loss + ((rb.unplayable?.length || 0) ? 40 : 0)) : -1;
    return sb - sa;
  });

  const list = D.positions, idx = list.indexOf(byId[p.id]);
  const go = d => { S.spotlightJudge = null; location.hash = `verify/${list[(idx + d + list.length) % list.length].id}`; };
  const toggleTool = t => { S.activeTool = S.activeTool === t ? null : t; renderPosition(); };

  const left = h("div", { class: "card", style: "margin-top:0" },
    boardEl(),
    h("div", { class: "controls" },
      h("strong", {}, `${(S.setup?.fen ?? p.fen).split(" ")[1] === "w" ? "White" : "Black"} to move`),
      h("button", { onclick: () => { S.flip = !S.flip; renderPosition(); } }, "Flip"),
      idx >= 0 && !S.setup && h("button", { onclick: () => go(-1) }, "← Prev"),
      idx >= 0 && !S.setup && h("button", { onclick: () => go(1) }, "Next →"),
      (live || S.setup) && h("button", { onclick: () => { S.game = null; openPosition(D.positions[0]); location.hash = `verify/${D.positions[0].id}`; } }, "Back to benchmark")
    ),
    status.engine && !S.setup && h("p", { class: "sub", style: "margin:.1rem 0 .6rem;font-size:.83rem" }, "Drag a piece to score your own move."),
    S.msg && h("p", { class: "error", role: "alert" }, S.msg),
    S.busy && h("p", { role: "status" }, S.busy + " …"),
    S.game && gameStepper(),
    h("label", { class: "sub", style: "display:grid;gap:.2rem;font-size:.82rem" },
      "Position",
      h("select", { onchange: e => { S.spotlightJudge = null; location.hash = `verify/${e.target.value}`; } },
        idx < 0 && h("option", { selected: true }, "Custom live position"),
        Object.entries(Object.groupBy(list, q => q.stratum)).map(([s, ps]) =>
          h("optgroup", { label: STRATA[s] ?? s }, ps.map((q, i) => h("option", { value: q.id, selected: q.id === p.id }, `${STRATA[s] ?? s} #${i + 1} (${q.id})`)))
        )
      )
    )
  );

  if (S.setup) {
    root.replaceChildren(h("div", { class: "split" }, left, h("div", { class: "card", style: "margin-top:0" },
      h("h1", {}, "Drag a piece to score a move"),
      h("p", { class: "sub" }, "Stockfish 18 compares it with the best move and a few alternatives.")
    )));
    return;
  }

  const order = [...p.candidates].sort((a, b) => a.rank - b.rank), sel = p.candidates.find(c => c.key === S.sel);
  const got = Object.values(S.results).filter(r => r && r !== "waiting"), wrong = got.filter(r => cand(p, r.ranking[0]).loss >= HIT).length;
  const title = !got.length ? "Stockfish 18 verdicts" : wrong ? `${wrong} of ${got.length} LLM judges picked a blunder` : `All ${got.length} LLM judges picked a good move`;

  const right = h("div", { class: "card", style: "margin-top:0" },
    h("h1", {}, title),
    h("p", { class: "sub" }, live ? "Custom position" : `${STRATA[p.stratum] ?? p.stratum} · ${p.id}`, info("Each dot is one judge's 0–100 score for the move. The dark bar is Stockfish 18: right = best, left = blunder.")),
    !live && h("div", { class: "controls", style: "margin:.4rem 0 .6rem" },
      h("span", { class: "sub" }, "Prompt"),
      h("select", { onchange: e => openPosition(p, e.target.value, S.sel) },
        Object.entries(COND).map(([k, v]) => { const n = runsFor(p.id, k).length; return h("option", { value: k, selected: k === S.cond, disabled: !n }, n ? v : `${v} (not run)`); })
      )
    ),
    h("div", { class: "legend" },
      h("span", { class: "key" }, h("i", { class: "tick" }), "Stockfish 18"),
      js.filter(j => S.results[j]).map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` }), labels[j] || j))
    ),
    h("table", { class: "moves" },
      h("thead", {}, h("tr", {}, h("th", {}, "Move"), h("th", {}, "Stockfish"), h("th", {}, h("span", { class: "scale" }, h("span", {}, "0 Blunder"), h("span", {}, "100 Best"))))),
      h("tbody", {}, order.map(c =>
        h("tr", { class: c.key === S.sel ? "on" : "" },
          h("td", {}, h("button", { class: "mv", onclick: () => { S.sel = c.key; renderPosition(); } }, c.san)),
          h("td", {}, c.rank === 1 ? "Best" : c.band[0].toUpperCase() + c.band.slice(1), h("br"), h("span", { class: "sub", style: "font-size:.8rem" }, c.loss < 0.05 ? "loses 0 pts" : `loses ${c.loss.toFixed(0)} pts`, p.played === c.uci ? (live ? " · yours" : " · played") : "")),
          h("td", {}, strip(c))
        )
      ))
    ),
    h("div", { class: "line" },
      h("strong", {}, `After ${sel.san}: `), sel.pv_san,
      h("div", { class: "sub", style: "font-size:.82rem" }, sel.mate ? `${(((S.setup?.fen ?? p.fen).split(" ")[1] === "w") === (sel.mate > 0)) ? "White" : "Black"} mates in ${Math.abs(sel.mate)}` : `Eval ${(sel.cp / 100).toFixed(2)} cp · win chance ${sel.win.toFixed(0)}%`)
    ),
    h("div", { class: "tool-bar" },
      h("button", { class: `tab-btn${S.activeTool === "rationale" ? " active" : ""}`, onclick: () => toggleTool("rationale") }, "Check a rationale"),
      h("button", { class: `tab-btn${S.activeTool === "byok" ? " active" : ""}`, onclick: () => toggleTool("byok") }, "Test a model"),
      h("button", { class: `tab-btn${S.activeTool === "fen" ? " active" : ""}`, onclick: () => toggleTool("fen") }, "Custom FEN / PGN")
    ),
    renderActiveToolPanel(),
    h("h2", { style: "margin-top:1rem" }, "Judges", info("Worst first. Red dotted underline = a move that cannot be played, caught by python-chess.")),
    js.map((j, i) => verdict(j, p, i === 0)),
    live && !got.length && h("p", { class: "sub" }, "Use “Test a model” above to ask an LLM about this position."),
    !live && !got.length && h("p", { class: "sub" }, "No stored verdicts for this condition.")
  );
  root.replaceChildren(h("div", { class: "split" }, left, right));
}

async function loadText() {
  const t = (S.draft = $("#load").value.trim());
  if (!t) return;
  S.msg = null;
  try {
    if (/^\s*[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}/.test(t)) { S.game = null; await setup(t); }
    else { const g = await api("/api/pgn", { pgn: t }); S.game = { ...g, at: 0 }; await setup(g.plies[0].fen); }
  } catch (e) { S.msg = e.message; renderPosition(); }
}

async function setup(fen) {
  const r = await api("/api/position", { fen });
  if (r.over) throw new Error("The game is already over in this position.");
  Object.assign(S, { setup: { fen: r.fen }, legal: r.legal, from: null, msg: null, flip: r.turn === "black" });
  renderPosition();
}

function gameStepper() {
  const g = S.game, m = g.plies[g.at];
  const step = d => { g.at = Math.max(0, Math.min(g.plies.length - 1, g.at + d)); setup(g.plies[g.at].fen).catch(e => { S.msg = e.message; renderPosition(); }); };
  return h("div", {}, h("p", { class: "sub" }, `${g.title}. Next: ${m.no}${m.white ? "." : "…"} ${m.san}`),
    h("div", { class: "controls" }, h("button", { onclick: () => step(-1), disabled: !g.at || !!S.busy }, "Earlier"), h("button", { onclick: () => step(1), disabled: g.at === g.plies.length - 1 || !!S.busy }, "Later"), h("button", { class: "primary", disabled: !!S.busy, onclick: () => playMove(m.fen, m) }, `Score ${m.san}`)));
}

/* ---------- FAILURE MAP VIEW ---------- */
const pick = (label, value, options, set) => h("label", {}, label, h("select", { onchange: e => set(e.target.value) }, options.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));

function renderMap() {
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
  pts.forEach((d, i) => svg.append(hover(h("circle", { class: "pt", cx: x(d.c.loss) + (((i * 7) % 11) - 5), cy: y(d.s), r: 3.8, fill: color[d.r.judge] || "#174c3c", "fill-opacity": 0.55, onclick: () => jump(d) }), `${labels[d.r.judge]}\n${d.c.san}: scored ${d.s}, loses ${d.c.loss.toFixed(1)} win%\nClick to open`)));
  svg.append(h("text", { class: "strong", x: W - R - 8, y: T + 18, "text-anchor": "end" }, `Praised blunders: ${praised.length}`), h("text", { class: "strong", x: L + 6, y: H - B - 8 }, `Missed best moves: ${missed.length}`));

  // Show both error types side by side instead of one list that the larger gap of missed moves always wins.
  const worstP = praised.map(d => ({ ...d, gap: d.s - (100 - d.c.loss) })).sort((a, b) => b.gap - a.gap).slice(0, 6);
  const worstM = missed.map(d => ({ ...d, gap: 100 - d.c.loss - d.s })).sort((a, b) => b.gap - a.gap).slice(0, 6);
  const row = (d, text) => h("li", {}, h("button", { onclick: () => jump(d) }, h("i", { class: "dot", style: `background:${color[d.r.judge]}` }), h("span", {}, h("strong", {}, d.c.san), ` · ${text}`, h("br"), h("span", { class: "sub", style: "font-size:.82rem" }, `${labels[d.r.judge]} · ${STRATA[d.p.stratum] ?? d.p.stratum}`))));
  const set = k => v => { m[k] = v; renderMap(); };

  $("#view-map").replaceChildren(
    h("div", { class: "card", style: "margin-top:0" },
      h("h1", {}, "Failure Map", info(`Each dot is one move: the judge's score against the win% it loses. Shaded corners: blunders (lose ${PRAISE.loss}+) scored ${PRAISE.score}+, and near-best moves (lose under ${MISS.loss}) scored ${MISS.score} or less. Click a dot to open the position.`)),
      h("div", { class: "filters" },
        pick("Judge", m.judge, [["all", "All judges"], ...Object.entries(D.judges)], set("judge")),
        pick("Category", m.stratum, [["all", "All categories"], ...Object.keys(STRATA).filter(k => k !== "live").map(s => [s, STRATA[s]])], set("stratum")),
        pick("Prompt", m.cond, Object.entries(COND).filter(([k]) => D.runs.some(r => r.condition === k)), set("cond"))
      ),
      h("div", { class: "legend" }, Object.keys(D.judges).filter(j => pts.some(d => d.r.judge === j)).map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j])), h("span", { class: "sub legend-count" }, `${pts.length.toLocaleString()} moves · ${new Set(pts.map(d => d.p.id)).size} positions`)),
      h("div", { class: "mapgrid" },
        pts.length ? h("div", {}, svg) : h("p", {}, "No judgements match these filters."),
        h("div", {},
          h("h2", { style: "margin-top:0" }, "Praised blunders"),
          worstP.length ? h("ul", { class: "list" }, worstP.map(d => row(d, `loses ${d.c.loss.toFixed(0)}, scored ${d.s}`))) : h("p", { class: "sub" }, "None under these filters."),
          h("h2", {}, "Missed best moves"),
          worstM.length ? h("ul", { class: "list" }, worstM.map(d => row(d, d.c.loss < 0.05 ? `scored ${d.s}` : `loses ${d.c.loss.toFixed(1)}, scored ${d.s}`))) : h("p", { class: "sub" }, "None under these filters."))
      )
    )
  );
}

function jump(d) {
  tip.hidden = true; S.spotlightJudge = d.r.judge; S.pending = { cond: d.r.condition, sel: d.c.key };
  const t = `#verify/${d.p.id}`;
  if (location.hash === t) route(); else location.hash = t;
}

/* ---------- LEADERBOARD VIEW ---------- */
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
  // A row may start with { cls } to style it, e.g. the first reference row.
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

  $("#view-leaderboard").replaceChildren(
    h("div", { class: `lb${S.showCI ? "" : " hide-ci"}` },
    h("div", { class: "page-head" },
      h("div", {},
        h("h1", {}, "Leaderboard"),
        h("p", { class: "sub" }, `${D.positions.length} positions · Stockfish 18 at 4M nodes per move`, info("Moves are graded by Stockfish 18; moves cited in rationales are checked with python-chess. Intervals are 95% bootstrap intervals."))
      ),
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: !!S.showCI, onchange: e => { S.showCI = e.target.checked; renderLeaderboard(); } }), "Show 95% intervals")
    ),
    h("div", { class: "card" },
      table(["Judge", "Good top choice", "Pairwise acc.", "Kendall τb", "Mean conf.", h("span", { title: "Lower is better" }, "Brier"), "Illegal rationale", "No answer"], [
        ...R.map(([j, r]) => {
          const jst = D.justify?.[j];
          return [name(j), num(r.hit), num(r.pair), num(r.tau, f2), num(r.confidence), num(r.brier, f2),
            jst ? h("span", { title: `${jst.grounded?.ungrounded ?? 0} illegal moves in total` }, pct1(jst.replies_with_ungrounded_pct), h("small", { class: "ci" }, `${jst.grounded?.ungrounded ?? 0} illegal moves`)) : h("span", { class: "none" }, "—"),
            h("span", {}, `${D.no_answer[j] ?? 0} / ${(D.asked[j] ?? r.n_judgements).toLocaleString()}`)];
        }),
        ...D.baselines.filter(b => !b.nodes || [1, 1000].includes(b.nodes)).map((b, i) => [{ cls: i === 0 ? "first-baseline" : "" }, h("span", { class: "key" }, h("i", { class: "tick" }), b.label), num(b.hit), num(b.pair), num(b.tau, f2), ...Array(4).fill(h("span", { class: "none" }, "—"))]),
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
        R.map(([j]) => { const s = D.justify?.[j]; if (!s) return [name(j), ...Array(7).fill(h("span", { class: "none" }, "—"))]; return [name(j), String(s.with_text), String(s.mentions_per_reply), pct1(s.ungrounded_mentions_pct), h("strong", {}, pct1(s.replies_with_ungrounded_pct)), pct1(s.names_top_choice_pct), pct1(s.opens_with_top_choice_pct), pct1(s.score_ranking_contradiction_pct)]; }))
    ),
    h("details", { class: "section-fold" }, h("summary", {}, "Perturbations vs. reruns (100 positions)"),
      h("p", { class: "sub", style: "margin:.4rem 0" }, "How often the top pick changes. Identical reruns already change it, so compare each column with the first."),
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
    ))
  );
}

/* ---------- EVALUATE & API VIEW ---------- */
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
  const btn = h("button", { class: "copy", onclick: () => { navigator.clipboard?.writeText(cur[1]); btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1200); } }, "Copy");
  return h("div", { class: "card code-tabs" },
    h("div", { class: "code-tabs-bar", role: "tablist" },
      tabs.map(([t]) => h("button", { role: "tab", "aria-selected": String(t === cur[0]), class: t === cur[0] ? "on" : "", onclick: () => { S.apiTab = t; renderEvaluate(); } }, t)),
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
        h("button", { class: "primary", onclick: () => { location.hash = "leaderboard"; } }, "Leaderboard"),
        h("button", { onclick: () => { S.map.judge = u.last.judge_id; location.hash = "map"; } }, "Failure Map"),
        h("button", { onclick: () => { S.spotlightJudge = u.last.judge_id; location.hash = `verify/${u.last.runs[0]?.id || D.positions[0].id}`; } }, "Boards")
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
        h("button", { class: "primary", disabled: u.busy, onclick: runTraceUpload }, u.busy ? "Checking …" : "Compare"),
        h("button", { disabled: u.busy, onclick: () => loadSampleTrace(true) }, "Load sample (30 positions)"),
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
  const alias = { position: "verify", report: "leaderboard", reliability: "leaderboard", upload: "evaluate", custom: "evaluate", api: "evaluate" };
  const mapped = alias[rawView] || rawView;
  const valid = ["home", "verify", "map", "leaderboard", "evaluate"];
  const view = valid.includes(mapped) ? mapped : "home";
  for (const s of valid) $(`#view-${s}`).hidden = s !== view;
  document.querySelectorAll(".nav-links a").forEach(a =>
    a.dataset.view === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")
  );
  if (view === "home") renderHome();
  else if (view === "map") renderMap();
  else if (view === "leaderboard") renderLeaderboard();
  else if (view === "evaluate") renderEvaluate();
  else {
    const q = S.pending; S.pending = null;
    if (id && byId[id] && (S.pos?.id !== id || q || S.setup)) { S.game = null; openPosition(byId[id], q?.cond, q?.sel); }
    else renderPosition();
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
  if (homePresets.length) loadHomeDemo(homePresets[0], homePresets[0].presetId);
  if (D.note) { $("#note").textContent = D.note; $("#note").hidden = false; }
  const first = showcaseList[0];
  S.spotlightJudge = first?.r.judge ?? "gemini-3.6-flash";
  openPosition(first?.p ?? D.positions[0]);
  addEventListener("hashchange", route);
  route();
} catch (e) {
  $("main").replaceChildren(h("p", { class: "error" }, `Could not load VeriChess data: ${e.message}`));
}

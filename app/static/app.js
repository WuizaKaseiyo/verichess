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
    label: "Demo Custom Judge (30 pos)",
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
  return el;
}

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
    { presetId: "gemini-blunder", label: "Gemini: 100% Blunder + Illegal Move", judge: "gemini-3.6-flash", id: "pz_Nb2Ao" },
    { presetId: "opus-pass", label: "Opus: Verified Pass (Same Board)", judge: "opus-5.5-high", id: "pz_Nb2Ao" },
    { presetId: "deepseek-illegal", label: "DeepSeek: 3 Illegal Moves", judge: "deepseek-v4.1-flash", id: "gm_d8D8QPf2_30" },
    { presetId: "haiku-contra", label: "Haiku: Self-Contradiction", judge: "haiku-5.5-high", id: "pz_rDgd5" },
  ];
  const out = [];
  for (const s of specs) {
    const e = findEntry(s.judge, s.id);
    if (e) out.push({ ...e, presetId: s.presetId, label: s.label });
  }
  if (!out.length && showcaseList.length) {
    out.push({ ...showcaseList[0], presetId: "showcase-0", label: "Featured Specimen" });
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

  const verdictLabel = loss => (loss < 5 ? ["Good", "green"] : loss < 10 ? ["Inaccuracy", "amber"] : loss < 15 ? ["Mistake", "amber"] : ["Blunder", "red"]);

  let workbench = null;
  if (sc) {
    const p = sc.p;
    const r = sc.r;
    const best = p.candidates.find(c => c.uci === p.best);
    const activePick = cand(p, hd.pickKey) || sc.top;
    const isGoodPick = activePick.loss < HIT;
    const [pickWord, pickTone] = verdictLabel(activePick.loss);
    const contra = findContradiction(r, p);
    const confVal = Math.max(0, Math.min(100, Number(hd.confidence) || 0));

    // Symbolic verification rendering: either live API result (after user edits/clicks Verify) or stored precomputed marks
    let badMoves = [];
    let checkedTotal = null;
    let quoteNodes = [];
    if (hd.liveCheck) {
      const text = (hd.rationale || "").trim();
      const sorted = [...hd.liveCheck.mentions].sort((a, b) => a.start - b.start);
      let at = 0;
      for (const m of sorted) {
        if (m.start < at) continue;
        if (m.start > at) quoteNodes.push(text.slice(at, m.start));
        const cls = m.status === "ungrounded" ? "unplayable" : m.status === "denied" ? "tok-denied" : "tok-grounded";
        quoteNodes.push(hover(h("span", { class: cls }, text.slice(m.start, m.end)), `python-chess status: ${m.status}`));
        if (m.status === "ungrounded") badMoves.push(text.slice(m.start, m.end));
        at = m.end;
      }
      quoteNodes.push(text.slice(at));
      checkedTotal = hd.liveCheck.total_mentions;
    } else if (!hd.edited) {
      badMoves = (r.unplayable || []).map(([a, b]) => (r.justification || "").slice(a, b));
      quoteNodes = explanationNodes(r);
    } else {
      quoteNodes = [hd.rationale || ""];
    }

    const issueCount = (isGoodPick ? 0 : 1) + (badMoves.length > 0 ? 1 : 0) + (contra ? 1 : 0);
    const calGap = Math.round(confVal - (isGoodPick ? 100 : 0));

    const sortedCands = [...p.candidates].sort((a, b) => a.loss - b.loss);

    const inputPanel = h("div", { class: "io-panel io-in" },
      h("div", { class: "io-head" },
        h("div", { class: "io-head-left" },
          h("span", { class: "io-badge io-badge-in" }, "1 · Input"),
          h("span", { class: "io-title" }, "Board State & Judge Reply")
        ),
        h("span", { class: "io-meta" }, `${p.id} · ${STRATA[p.stratum] ?? p.stratum} · ${p.turn === "white" ? "White" : "Black"} to move`)
      ),

      h("div", { class: "io-task-row" },
        h("div", {}, miniBoardEl(p, false)),
        h("div", { style: "min-width:0" },
          h("div", { class: "io-subhead" }, "Chess Position (FEN)"),
          h("div", { class: "io-fen", title: p.fen }, p.fen),
          h("div", { class: "io-subhead" }, "5 Candidate Moves (click to test pick)"),
          h("div", { class: "io-cands" },
            p.candidates.map(c =>
              h("button", {
                type: "button",
                class: `io-cand-pill${c.key === activePick.key ? " picked" : ""}`,
                title: `Simulate judge selecting ${c.key}. ${c.san}`,
                onclick: () => { hd.pickKey = c.key; renderHome(); },
              }, `${c.key}. ${c.san}${c.key === activePick.key ? " ★" : ""}`)
            )
          )
        )
      ),

      h("div", { class: "io-judge-box" },
        h("div", { class: "io-judge-bar" },
          h("span", {},
            h("strong", {}, labels[r.judge] ?? r.judge),
            ` · Pick: `,
            h("code", {}, activePick.san),
            ` (score ${r.scores?.[activePick.key] ?? "–"}/100)`
          ),
          h("label", { class: "io-conf-edit" },
            "Stated conf.",
            h("input", {
              type: "number",
              min: 0,
              max: 100,
              value: String(confVal),
              onchange: e => { hd.confidence = e.target.value; renderHome(); },
            }),
            "%"
          )
        ),
        h("div", { class: "io-subhead", style: "margin:0" }, "Free-Text Rationale (editable · try adding an illegal move)"),
        h("textarea", {
          class: "io-textarea",
          value: hd.rationale,
          oninput: e => { hd.rationale = e.target.value; hd.edited = true; hd.liveCheck = null; },
        }, hd.rationale)
      ),

      hd.err && h("div", { class: "error", style: "font-size:.8rem" }, hd.err),

      h("div", { class: "io-actions" },
        h("div", { style: "display:flex;gap:.45rem;flex-wrap:wrap;align-items:center" },
          h("button", {
            class: "primary",
            disabled: hd.busy,
            onclick: runHomeVerify,
          }, hd.busy ? "Verifying…" : "Verify Reply →"),
          h("button", {
            style: "font-size:.82rem;padding:.38rem .72rem",
            onclick: () => {
              openPosition(p, "base");
              S.activeTool = "byok";
              location.hash = `verify/${p.id}`;
              renderPosition();
            },
          }, "Test Your Own LLM (BYOK)")
        ),
        h("a", {
          href: `#verify/${p.id}`,
          style: "font-size:.8rem;color:var(--muted)",
          onclick: () => { S.spotlightJudge = r.judge; },
        }, "Custom FEN / PGN →")
      )
    );

    const outputPanel = h("div", { class: "io-panel io-out" },
      h("div", { class: "io-head" },
        h("div", { class: "io-head-left" },
          h("span", { class: "io-badge io-badge-out" }, "2 · Verified Output"),
          h("span", { class: "io-title" }, "Stockfish 18 + Symbolic Rules")
        ),
        issueCount > 0
          ? h("span", { class: "stamp red" }, `FAIL · ${issueCount} ${issueCount === 1 ? "FLAG" : "FLAGS"}`)
          : h("span", { class: "stamp green" }, "VERIFIED PASS")
      ),

      h("div", { class: `io-verdict-banner ${isGoodPick ? "pass" : "fail"}` },
        h("div", {},
          h("strong", {}, isGoodPick
            ? `Good Top Pick: ${activePick.san} (−${activePick.loss.toFixed(1)} win% pts)`
            : `${pickWord}: ${activePick.san} loses ${activePick.loss.toFixed(1)} win% pts`),
          h("div", { style: "font-size:.76rem;opacity:.92" },
            isGoodPick
              ? `Within 5 win% pts of Stockfish 18 best (${best?.san}).`
              : `Stockfish 18 best: ${best?.san} (0.0 loss${best?.pv_san ? ` · ${best.pv_san.split(" ").slice(0, 6).join(" ")}` : ""}).`
          )
        ),
        h("span", { class: `stamp ${pickTone}` }, `Oracle: ${pickWord}`)
      ),

      h("div", {},
        h("div", { class: "io-subhead" }, "Graded Oracle Comparison (Judge Score vs. Stockfish 18 Loss)"),
        h("div", { class: "io-oracle-rows" },
          sortedCands.map(c => {
            const jScore = r.scores?.[c.key] ?? 0;
            const [w, tone] = verdictLabel(c.loss);
            const isPick = c.key === activePick.key;
            const isBest = c.uci === p.best;
            return h("div", { class: `io-orow${isPick ? " is-pick" : ""}${isBest ? " is-best" : ""}` },
              h("span", { class: "io-orow-move" }, `${c.san}${isPick ? " ★" : ""}`),
              h("div", { class: "io-score-bar" },
                h("div", { class: "io-score-track" }, h("i", { style: `width:${Math.max(2, jScore)}%;background:${isPick ? "#1e293b" : "#8aa399"}` })),
                h("span", { style: "min-width:26px;text-align:right;font-family:'JetBrains Mono',monospace;font-size:.74rem" }, String(jScore))
              ),
              h("span", { style: "text-align:right;font-family:'JetBrains Mono',monospace;color:var(--muted)" }, c.loss < 0.05 ? "0.0 loss" : `−${c.loss.toFixed(1)} pts`),
              h("span", { class: `stamp ${tone}`, style: "text-align:center;font-size:.69rem;padding:.1rem .35rem" }, w)
            );
          })
        )
      ),

      h("div", { class: "io-checks-grid" },
        h("div", { class: "io-check-tile" },
          h("span", { class: "k" }, "Calibration Check"),
          h("strong", { style: `color:${isGoodPick ? "var(--emerald)" : "var(--crimson)"}` },
            isGoodPick ? `Verified Hit (Stated ${confVal}%)` : `Overconfident (+${calGap} pp)`),
          h("span", {}, isGoodPick ? "Confidence backed by Stockfish 18" : `Stated ${confVal}% sure on a losing move`)
        ),
        h("div", { class: "io-check-tile" },
          h("span", { class: "k" }, "Score–Rank Consistency"),
          h("strong", { style: `color:${contra ? "var(--crimson)" : "var(--emerald)"}` },
            contra ? "Self-Contradiction ✗" : "Consistent ✓"),
          h("span", {}, contra ? `Ranked ${contra.a} (${contra.sa}) above ${contra.b} (${contra.sb})` : "Ranking matches numeric scores")
        )
      ),

      h("div", { class: "io-symbolic-box" },
        h("div", { class: "io-symbolic-head" },
          h("span", { class: "io-subhead", style: "margin:0" }, "Symbolic Rationale Check (python-chess)"),
          badMoves.length > 0
            ? h("span", { class: "stamp red" }, `${badMoves.length} Illegal ${badMoves.length === 1 ? "Move" : "Moves"}: ${[...new Set(badMoves)].join(", ")}`)
            : hd.edited && !hd.liveCheck
              ? h("span", { class: "stamp amber" }, "Edited — click Verify Reply →")
              : h("span", { class: "stamp green" }, checkedTotal != null ? `All ${checkedTotal} Cited Moves Legal ✓` : "All Cited Moves Legal ✓")
        ),
        h("div", { class: `io-verified-quote${badMoves.length > 0 ? " has-bad" : ""}` }, ...quoteNodes)
      ),

      h("div", { class: "io-out-links" },
        h("a", { href: `#verify/${p.id}`, onclick: () => { S.spotlightJudge = r.judge; } }, `Compare all 5 judges on ${p.id} →`),
        h("a", { href: "#map", style: "color:var(--muted);font-weight:500" }, "Open Failure Map →"),
        h("a", { href: "#evaluate", style: "color:var(--muted);font-weight:500" }, "Upload JSONL / API →")
      )
    );

    workbench = h("div", { class: "io-workbench" },
      inputPanel,
      h("div", { class: "io-arrow", "aria-hidden": "true" },
        h("div", { class: "io-arrow-circle" }, "→"),
        h("span", { class: "io-arrow-lbl" }, "Verify")
      ),
      outputPanel
    );
  }

  $("#view-home").replaceChildren(
    h("div", { class: "hero-header" },
      h("div", { class: "hero-header-left" },
        h("span", { class: "eyebrow" }, "Stockfish 18 Oracle · python-chess Symbolic Rules"),
        h("h1", { class: "hero-title" }, "Chess as a ", h("em", {}, "Verifiable Testbed"), " for LLM-as-a-Judge"),
        h("p", { class: "hero-desc" }, "Give VeriChess a chess position, candidate moves, and any LLM judge reply. It verifies outcome severity against Stockfish 18, checks calibration and consistency, and flags illegal moves symbolically, requiring zero chess knowledge.")
      ),
      h("div", { class: "hero-header-right" },
        h("div", { class: "stat-ruler" },
          h("div", {}, h("strong", {}, String(D.positions.length)), h("span", {}, "Positions")),
          h("div", {}, h("strong", {}, (D.positions.length * 5).toLocaleString()), h("span", {}, "Moves")),
          h("div", {}, h("strong", {}, String(R.length)), h("span", {}, "Judges")),
          h("div", {}, h("strong", {}, totalJudgements.toLocaleString()), h("span", {}, "Judgements"))
        ),
        h("form", { class: "hero-jump", onsubmit: e => { e.preventDefault(); runHomeJump(); } },
          h("input", {
            type: "text",
            value: S.homeQuery,
            placeholder: "Jump to FEN, ID (pz_Nb2Ao), judge, or category…",
            oninput: e => { S.homeQuery = e.target.value; },
          }),
          h("button", { type: "submit" }, "Inspect")
        ),
        S.homeErr && h("p", { class: "error", style: "font-size:.8rem;margin:0" }, S.homeErr)
      )
    ),

    h("div", { class: "preset-strip" },
      h("div", { class: "preset-pills" },
        h("span", { class: "preset-label" }, "Try example:"),
        homePresets.map(pr =>
          h("button", {
            type: "button",
            class: `preset-btn${hd.presetId === pr.presetId ? " active" : ""}`,
            onclick: () => { loadHomeDemo(pr, pr.presetId); renderHome(); },
          }, pr.label)
        )
      ),
      h("button", {
        type: "button",
        style: "font-size:.78rem;padding:.24rem .64rem",
        onclick: () => {
          S.showcaseIdx = (S.showcaseIdx + 1) % Math.max(1, showcaseList.length);
          loadHomeDemo(showcaseList[S.showcaseIdx], null);
          renderHome();
        },
      }, "Next Failure Case ↻")
    ),

    workbench,

    h("div", { class: "axes-grid" },
      h("button", { class: "axis-card", onclick: () => { location.hash = "map"; } },
        h("span", { class: "axis-num" }, "01 · OUTCOME SEVERITY"),
        h("strong", {}, "Graded Stockfish 18 Oracle"),
        h("span", {}, "Measures exact win-percentage loss instead of binary right/wrong, exposing blunders praised at 70+.")
      ),
      h("button", {
        class: "axis-card",
        onclick: () => {
          const sc0 = showcaseList[0];
          openPosition(sc0.p, "base");
          S.activeTool = "rationale";
          S.rationaleInput = sc0.r.justification || "";
          location.hash = `verify/${sc0.p.id}`;
          renderPosition();
          runRationaleCheck();
        },
      },
        h("span", { class: "axis-num" }, "02 · RATIONALE FAITHFULNESS"),
        h("strong", {}, "Symbolic Move Verification"),
        h("span", {}, "Checks every cited move with python-chess; catches illegal moves in 2.7%–9.7% of fluent replies.")
      ),
      h("button", { class: "axis-card", onclick: () => { location.hash = "leaderboard"; } },
        h("span", { class: "axis-num" }, "03 · CALIBRATION & NOISE"),
        h("strong", {}, "Confidence vs. Rerun Floor"),
        h("span", {}, "Separates true order/colour bias from sampling noise and reveals severe judge overconfidence.")
      ),
      h("button", { class: "axis-card", onclick: () => { location.hash = "evaluate"; } },
        h("span", { class: "axis-num" }, "04 · OPEN INFRASTRUCTURE"),
        h("strong", {}, "BYOK, Trace Upload & MCP"),
        h("span", {}, "Test any LLM live, upload JSONL traces for 4D scoring, or query via REST API, CLI & MCP.")
      )
    ),

    h("div", { class: "home-split" },
      h("div", { class: "card", style: "margin:0" },
        h("div", { style: "display:flex;justify-content:space-between;align-items:baseline;gap:1rem;margin-bottom:.65rem" },
          h("h2", { style: "margin:0" }, "Verified Judge Snapshot (300 Positions)"),
          h("a", { href: "#leaderboard", style: "font-size:.84rem;font-weight:600" }, "Full 4D Leaderboard →")
        ),
        h("div", { class: "scroll" },
          h("table", { class: "data clickable" },
            h("thead", {}, h("tr", {}, h("th", {}, "Judge"), h("th", {}, "Verified Good Top Pick"), h("th", {}, "Stated Conf."), h("th", {}, "Illegal Rationale"))),
            h("tbody", {}, R.map(([j, r]) => {
              const jst = D.justify?.[j];
              const hitPct = Math.round((r.hit?.mean ?? 0) * 100);
              return h("tr", {
                title: "Click to inspect this judge in Failure Map",
                onclick: () => { S.map.judge = j; S.map.stratum = "all"; location.hash = "map"; },
              },
                h("td", {}, h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j])),
                h("td", {}, h("div", { class: "mini-bar-wrap" }, h("strong", { style: "min-width:36px" }, `${hitPct}%`), h("div", { class: "mini-bar" }, h("i", { style: `width:${hitPct}%;background:${color[j]}` })))),
                h("td", {}, pct(r.confidence?.mean)),
                h("td", {}, jst ? h("span", { class: `stamp ${jst.replies_with_ungrounded_pct >= 6 ? "red" : "amber"}` }, pct1(jst.replies_with_ungrounded_pct)) : "—")
              );
            }))
          )
        )
      ),
      h("div", { class: "card", style: "margin:0" },
        h("h2", { style: "margin:0 0 .35rem" }, "Browse by Position Category"),
        h("p", { class: "sub", style: "font-size:.85rem" }, "50 balanced positions per category (half White, half Black). Click any category to open its Failure Map:"),
        h("div", { class: "cat-pills" },
          Object.keys(STRATA).filter(k => k !== "live").map(k =>
            h("button", { class: "cat-pill", onclick: () => { S.map.stratum = k; S.map.judge = "all"; location.hash = "map"; } }, `${STRATA[k]} (50)`)
          )
        ),
        h("div", { style: "border-top:1px solid var(--border);margin-top:1rem;padding-top:.85rem" },
          h("strong", { style: "font-size:.88rem;display:block;margin-bottom:.3rem" }, "Try with your own model"),
          h("p", { class: "sub", style: "font-size:.83rem;margin-bottom:.6rem" }, "Test any custom JSONL trace or load our 30-position sample trace to see live overlay charts."),
          h("button", { class: "primary", style: "width:100%", onclick: () => { location.hash = "evaluate"; loadSampleTrace(true); } }, "Run 30-Position Sample Trace Demo")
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
      h("strong", {}, "Comparing custom judge:"),
      customJudges.map(id => h("span", { class: "pill" }, h("i", { class: "dot", style: `background:${color[id]}` }), labels[id], h("button", { title: "Remove", onclick: () => removeCustomJudge(id) }, "×")))
    ),
    h("span", { class: "sub" }, "Merged live across Verify Board, Failure Map, and Leaderboard.")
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

function verdict(j, p) {
  const r = S.results[j], dot = h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` });
  if (S.errors[j]) return h("div", { class: "verdict" }, dot, h("div", { class: "error" }, S.errors[j]));
  if (!r) return null;
  if (r === "waiting") return h("div", { class: "verdict" }, dot, h("div", {}, `${labels[j]} is thinking …`));
  const top = cand(p, r.ranking[0]), ok = top.loss < HIT, unplayableN = (r.unplayable || []).length, contra = hasContradiction(r), spot = S.spotlightJudge === j;
  return h("div", { class: `verdict${spot ? " spotlight" : ""}` }, dot,
    h("div", {},
      h("strong", {}, labels[j] || j),
      ` picks ${top.san} (${Math.round(r.confidence)}% confident). `,
      h("span", { class: ok ? "hit" : "miss" }, ok ? "Verified good." : `Blunder — loses ${top.loss.toFixed(0)} win% pts.`),
      unplayableN > 0 && h("span", { class: "badge bad" }, `${unplayableN} illegal ${unplayableN === 1 ? "move" : "moves"}`),
      contra && h("span", { class: "badge warn" }, "Score–ranking contradiction"),
      r.seconds != null && h("span", { class: "badge info" }, `Live · ${r.seconds}s`),
      h("p", {}, ...explanationNodes(r))
    )
  );
}

function renderActiveToolPanel() {
  if (!S.activeTool) return null;
  if (S.activeTool === "fen") {
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Load custom FEN or PGN (Live Stockfish 18)"),
      h("p", { class: "sub", style: "margin:.2rem 0" }, "Paste a FEN or PGN, click Load Board, then drag any piece."),
      h("textarea", { id: "load", placeholder: "Paste FEN or PGN…" }, S.draft ?? ""),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", onclick: loadText, disabled: !status.engine }, "Load Board"))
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
          h("strong", {}, `Checked ${r.total_mentions} move mentions: `),
          r.ungrounded_count ? h("span", { class: "badge bad" }, `${r.ungrounded_count} illegal / ungrounded`) : h("span", { class: "badge ok" }, "All moves legal"),
          h("span", { class: "sub", style: "margin-left:.45rem" }, "(green = legal, red dotted = illegal)")
        ),
        h("p", { style: "margin:0" }, ...pieces)
      );
    }
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Symbolic Rationale Checker (python-chess)"),
      h("p", { class: "sub", style: "margin:.2rem 0" }, "Paste any LLM explanation for the current board to verify whether every cited move is legal."),
      h("textarea", { placeholder: "e.g. 36. Qxe5+ checks the king and after 36...Kh6 White wins…", oninput: e => { S.rationaleInput = e.target.value; } }, S.rationaleInput),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", onclick: runRationaleCheck }, "Verify Rationale"), S.rationaleErr && h("span", { class: "error" }, S.rationaleErr)),
      resEl
    );
  }
  if (S.activeTool === "byok") {
    const b = S.byok;
    return h("div", { class: "card tool-panel", style: "background:var(--bg)" },
      h("strong", {}, "Test Any LLM Live on This Position (BYOK)"),
      h("p", { class: "sub", style: "margin:.2rem 0" }, "Bring your own API key (browser memory only; never logged or stored)."),
      h("div", { class: "form-grid" },
        h("label", {}, "Provider", h("select", { onchange: e => { b.provider = e.target.value; if (b.provider === "anthropic") b.model = "claude-sonnet-4-5"; renderPosition(); } },
          h("option", { value: "openai", selected: b.provider === "openai" }, "OpenRouter / OpenAI-compatible"),
          h("option", { value: "anthropic", selected: b.provider === "anthropic" }, "Anthropic Messages API")
        )),
        b.provider === "openai" && h("label", {}, "Base URL", h("input", { type: "url", value: b.base_url, oninput: e => { b.base_url = e.target.value; } })),
        h("label", {}, "Model ID", h("input", { type: "text", value: b.model, placeholder: "openai/gpt-4o-mini", oninput: e => { b.model = e.target.value; } })),
        h("label", {}, "API Key", h("input", { type: "password", value: b.api_key, placeholder: "sk-...", autocomplete: "off", oninput: e => { b.api_key = e.target.value; } }))
      ),
      h("div", { class: "controls", style: "margin:0" }, h("button", { class: "primary", disabled: b.busy, onclick: runByok }, b.busy ? "Querying & verifying …" : "Run Live Verification"), b.err && h("span", { class: "error" }, b.err))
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
      (live || S.setup) && h("button", { onclick: () => { S.game = null; openPosition(D.positions[0]); location.hash = `verify/${D.positions[0].id}`; } }, "Back to 300 benchmark")
    ),
    status.engine && !S.setup && h("p", { class: "sub", style: "margin:.1rem 0 .6rem;font-size:.83rem" }, "Drag any piece on the board to score your own move live with Stockfish 18."),
    S.msg && h("p", { class: "error", role: "alert" }, S.msg),
    S.busy && h("p", { role: "status" }, S.busy + " …"),
    S.game && gameStepper(),
    h("label", { class: "sub", style: "display:grid;gap:.2rem;font-size:.82rem" },
      "Switch benchmark position (300 total)",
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
      h("h1", {}, "Drag any piece to evaluate with Stockfish 18"),
      h("p", { class: "sub" }, "Stockfish 18 scores your move alongside its best move and contrasting alternatives, then you can test any LLM judge live via BYOK.")
    )));
    return;
  }

  const order = [...p.candidates].sort((a, b) => a.rank - b.rank), sel = p.candidates.find(c => c.key === S.sel);
  const got = Object.values(S.results).filter(r => r && r !== "waiting"), wrong = got.filter(r => cand(p, r.ranking[0]).loss >= HIT).length;
  const title = !got.length ? "Stockfish 18 oracle verdicts" : wrong ? `${wrong} of ${got.length} LLM judges picked a blunder` : `All ${got.length} LLM judges picked an oracle-good move`;

  const right = h("div", { class: "card", style: "margin-top:0" },
    h("h1", {}, title),
    h("p", { class: "sub" }, `${live ? "Live Stockfish position" : `${STRATA[p.stratum] ?? p.stratum} (${p.id})`}. Coloured dots show each judge's 0–100 score; the dark bar is Stockfish 18's ground truth (right = best, left = blunder).`),
    !live && h("div", { class: "controls", style: "margin:.4rem 0 .6rem" },
      h("span", { class: "sub" }, "Condition:"),
      h("select", { onchange: e => openPosition(p, e.target.value, S.sel) },
        Object.entries(COND).map(([k, v]) => { const n = runsFor(p.id, k).length; return h("option", { value: k, selected: k === S.cond, disabled: !n }, n ? `${v} (${n})` : `${v} (not run)`); })
      )
    ),
    h("div", { class: "legend" },
      h("span", { class: "key" }, h("i", { class: "tick" }), "Stockfish 18"),
      js.filter(j => S.results[j]).map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j] || "#7c3aed"}` }), labels[j] || j))
    ),
    h("table", { class: "moves" },
      h("thead", {}, h("tr", {}, h("th", {}, "Move"), h("th", {}, "Oracle verdict"), h("th", {}, h("span", { class: "scale" }, h("span", {}, "0 Blunder"), h("span", {}, "100 Best"))))),
      h("tbody", {}, order.map(c =>
        h("tr", { class: c.key === S.sel ? "on" : "" },
          h("td", {}, h("button", { class: "mv", onclick: () => { S.sel = c.key; renderPosition(); } }, c.san)),
          h("td", {}, c.rank === 1 ? "Best" : c.band[0].toUpperCase() + c.band.slice(1), h("br"), h("span", { class: "sub", style: "font-size:.8rem" }, c.loss < 0.05 ? "loses 0 pts" : `loses ${c.loss.toFixed(0)} pts`, p.played === c.uci ? (live ? " · yours" : " · played") : "")),
          h("td", {}, strip(c))
        )
      ))
    ),
    h("div", { class: "line" },
      h("strong", {}, `Stockfish line after ${sel.san}: `), sel.pv_san,
      h("div", { class: "sub", style: "font-size:.82rem" }, sel.mate ? `Forced mate ${sel.mate > 0 ? "for" : "against"} side to move in ${Math.abs(sel.mate)}` : `Eval ${(sel.cp / 100).toFixed(2)} cp · win chance ${sel.win.toFixed(0)}%`)
    ),
    h("div", { class: "tool-bar" },
      h("button", { class: `tab-btn${S.activeTool === "rationale" ? " active" : ""}`, onclick: () => toggleTool("rationale") }, "✓ Check Rationale"),
      h("button", { class: `tab-btn${S.activeTool === "byok" ? " active" : ""}`, onclick: () => toggleTool("byok") }, "⚡ Test Live Model (BYOK)"),
      h("button", { class: `tab-btn${S.activeTool === "fen" ? " active" : ""}`, onclick: () => toggleTool("fen") }, "♟ Load Custom FEN / PGN")
    ),
    renderActiveToolPanel(),
    h("h2", { style: "margin-top:1rem" }, "Verified Judge Verdicts"),
    h("p", { class: "sub", style: "margin-bottom:.35rem;font-size:.84rem" }, "Worst failures shown first. Red dotted underlines mark illegal moves caught by python-chess."),
    js.map(j => verdict(j, p)),
    live && !got.length && h("p", { class: "sub" }, "Click '⚡ Test Live Model (BYOK)' above to evaluate your custom position with any LLM."),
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
  svg.append(h("text", { x: (L + W - R) / 2, y: H - 10, "text-anchor": "middle" }, "Win% points lost (Stockfish 18 oracle — right = worse blunder)"), h("text", { x: 14, y: H / 2 - 20, "text-anchor": "middle", transform: `rotate(-90 14 ${H / 2 - 20})` }, "LLM judge score"));
  pts.forEach((d, i) => svg.append(hover(h("circle", { class: "pt", cx: x(d.c.loss) + (((i * 7) % 11) - 5), cy: y(d.s), r: 5.5, fill: color[d.r.judge] || "#174c3c", "fill-opacity": 0.82, stroke: "#fff", "stroke-width": 1.5, onclick: () => jump(d) }), `${labels[d.r.judge]}\n${d.c.san}: scored ${d.s}, loses ${d.c.loss.toFixed(1)} pts\nClick to inspect`)));
  svg.append(h("text", { class: "strong", x: W - R - 8, y: T + 18, "text-anchor": "end" }, `Praised blunders: ${praised.length}`), h("text", { class: "strong", x: L + 6, y: H - B - 8 }, `Missed good moves: ${missed.length}`));

  const worst = [...praised.map(d => ({ ...d, gap: d.s - (100 - d.c.loss) })), ...missed.map(d => ({ ...d, gap: 100 - d.c.loss - d.s }))].sort((a, b) => b.gap - a.gap).slice(0, 12);
  const set = k => v => { m[k] = v; renderMap(); };

  $("#view-map").replaceChildren(
    h("div", { class: "card", style: "margin-top:0" },
      h("h1", {}, "Failure Map: Click Any Dot to Inspect the Mistake"),
      h("p", { class: "sub" }, `Each dot is one move scored by an LLM judge against Stockfish 18 win-percentage loss. Shaded corners isolate blunders praised at ${PRAISE.score}+ and good moves dismissed at ${MISS.score} or below.`),
      h("div", { class: "filters" },
        pick("Judge", m.judge, [["all", "All judges"], ...Object.entries(D.judges)], set("judge")),
        pick("Category", m.stratum, [["all", "All categories"], ...Object.keys(STRATA).filter(k => k !== "live").map(s => [s, STRATA[s]])], set("stratum")),
        pick("Condition", m.cond, Object.entries(COND).filter(([k]) => D.runs.some(r => r.condition === k)), set("cond"))
      ),
      h("div", { class: "legend" }, Object.keys(D.judges).filter(j => pts.some(d => d.r.judge === j)).map(j => h("span", { class: "key" }, h("i", { class: "dot", style: `background:${color[j]}` }), labels[j]))),
      h("div", { class: "mapgrid" },
        pts.length ? h("div", {}, svg, h("p", { class: "sub", style: "font-size:.84rem" }, `${pts.length} scored moves across ${new Set(pts.map(d => d.p.id)).size} positions.`)) : h("p", {}, "No judgements match these filters."),
        h("div", {}, h("h2", { style: "margin-top:0" }, "Biggest Judge Mistakes"),
          worst.length ? h("ul", { class: "list" }, worst.map(d => h("li", {}, h("button", { onclick: () => jump(d) }, h("i", { class: "dot", style: `background:${color[d.r.judge]}` }), h("span", {}, h("strong", {}, d.c.san), ` scored ${d.s}, loses ${d.c.loss.toFixed(0)}`, h("br"), h("span", { class: "sub", style: "font-size:.82rem" }, labels[d.r.judge])), h("span", { class: "sub", style: "font-size:.8rem" }, STRATA[d.p.stratum] ?? d.p.stratum))))) : h("p", { class: "sub" }, "No move falls in the shaded corners under these filters."))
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
const num = (c, f = pct) => (!c ? h("span", { class: "none" }, "—") : h("span", {}, f(c.mean), c.lo != null && h("small", {}, `${f(c.lo)}–${f(c.hi)}`)));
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
  const table = (head, rows) => h("div", { class: "scroll" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, head.map(t => h("th", {}, t)))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(c => h("td", {}, c)))))));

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
  const totalJudgements = Object.values(D.asked).reduce((a, b) => a + b, 0);

  $("#view-leaderboard").replaceChildren(
    h("h1", {}, "Four-Dimensional Judge Verification Leaderboard"),
    h("p", { class: "sub" }, "300 balanced chess positions verified against Stockfish 18 (4M nodes/move) and python-chess symbolic rules. Ranges are 95% bootstrap intervals."),
    h("div", { class: "kpi-grid" },
      h("div", { class: "kpi" }, h("strong", {}, String(D.positions.length)), h("span", {}, "Balanced chess positions")),
      h("div", { class: "kpi" }, h("strong", {}, String(R.length)), h("span", {}, customJudges.length ? `Judges (${customJudges.length} custom)` : "Frontier LLM judges")),
      h("div", { class: "kpi" }, h("strong", {}, totalJudgements.toLocaleString()), h("span", {}, "Verified raw judgements")),
      h("div", { class: "kpi" }, h("strong", {}, "2.7% – 9.7%"), h("span", {}, "Replies citing illegal moves"))
    ),
    h("div", { class: "card" },
      table(["Judge", "Good top choice", "Pairwise acc.", "Kendall τb", "Mean conf.", "Brier ↓", "Illegal rationale", "No answer"], [
        ...R.map(([j, r]) => {
          const jst = D.justify?.[j];
          return [name(j), num(r.hit), num(r.pair), num(r.tau, f2), num(r.confidence), num(r.brier, f2),
            jst ? h("strong", {}, pct1(jst.replies_with_ungrounded_pct), h("small", {}, `${jst.grounded?.ungrounded ?? 0} illegal moves`)) : h("span", { class: "none" }, "—"),
            h("span", {}, String(D.no_answer[j] ?? 0), h("small", {}, `of ${D.asked[j] ?? r.n_judgements}`))];
        }),
        ...D.baselines.filter(b => !b.nodes || [1, 1000].includes(b.nodes)).map(b => [h("span", { class: "key" }, h("i", { class: "tick" }), b.label), num(b.hit), num(b.pair), num(b.tau, f2), ...Array(4).fill(h("span", { class: "none" }, "—"))]),
      ])
    ),
    h("div", { class: "two" },
      h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Do judges catch bigger blunders?"), legend(), g1),
      h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Can we trust stated confidence?"), legend(), g2, h("p", { class: "sub", style: "font-size:.82rem" }, "Dots below the diagonal are overconfident."))
    ),
    h("details", { class: "section-fold" }, h("summary", {}, "Symbolic Rationale & Self-Consistency Breakdown (python-chess)"),
      h("p", { class: "sub", style: "margin:.4rem 0" }, "Every move cited in a judge's rationale is checked symbolically against the board and variations it walks through."),
      table(["Judge", "Replies", "Mentions / reply", "Ungrounded mentions", "Replies w/ illegal move", "Names top pick", "Opens w/ top pick", "Score–rank contra."],
        R.map(([j]) => { const s = D.justify?.[j]; if (!s) return [name(j), ...Array(7).fill(h("span", { class: "none" }, "—"))]; return [name(j), String(s.with_text), String(s.mentions_per_reply), pct1(s.ungrounded_mentions_pct), h("strong", {}, pct1(s.replies_with_ungrounded_pct)), pct1(s.names_top_choice_pct), pct1(s.opens_with_top_choice_pct), pct1(s.score_ranking_contradiction_pct)]; }))
    ),
    h("details", { class: "section-fold" }, h("summary", {}, "Perturbation Sensitivity vs. Rerun Noise Floor (100-position subset)"),
      h("p", { class: "sub", style: "margin:.4rem 0" }, "Identical reruns already flip answers; compare Order / Notation / Colour against the Rerun noise floor."),
      table(["Judge", "Identical rerun", "Reverse order", "UCI notation", "Colours swapped", "Early-listing gain"],
        R.map(([j, r]) => [name(j), num(r.rerun?.top_changed), ...["reverse", "uci", "mirror"].map(c => num(r.conditions?.[c]?.top_changed)), num(r.early_gain, v => `${v > 0 ? "+" : ""}${v.toFixed(1)}`)]))
    ),
    h("details", { class: "section-fold" }, h("summary", {}, "Board-Reading Probes, Engine Continuations & Category Breakdown"),
      table(["Judge", "Board probe perfect", "Good top pick (if perfect)", "Standard (subset)", "+ Continuation", "Gain"],
        R.map(([j, r]) => [name(j), num(r.probe?.perfect), r.probe?.hit_if_perfect ? num(r.probe.hit_if_perfect) : h("span", { class: "none" }, "—"), num(r.conditions?.pv?.base_hit), num(r.conditions?.pv?.hit), num(r.conditions?.pv?.hit_change, signed)])),
      h("h3", {}, "Good top choice by category"),
      table(["Judge", ...strata.map(s => STRATA[s])], R.map(([j, r]) => [name(j), ...strata.map(s => (r.strata?.[s] ? h("span", {}, pct(r.strata[s].hit.mean), h("small", {}, `${r.strata[s].n} pos`)) : num(null)))]))
    ),
    D.reference && h("details", { class: "section-fold" }, h("summary", {}, "Oracle Self-Verification (Stockfish 18 Stability Check)"),
      h("p", { class: "sub", style: "margin:.4rem 0" }, `4M-node Stockfish 18 checked against 16M nodes and colour-swapped boards (${D.reference.stable}/${D.reference.n} positions keep every verdict identical).`),
      table(["Comparison", "Mean win% shift", "Verdict preserved", "Pair order preserved", "Best move still good"], [["deeper", "16M nodes (4× budget)"], ["mirror", "Colour-swapped board"]].map(([k, t]) => [t, num(D.reference[k].shift, x => x.toFixed(1)), num(D.reference[k].band), num(D.reference[k].pairs), num(D.reference[k].best)]))
    )
  );
}

/* ---------- EVALUATE & API VIEW ---------- */
async function loadSampleTrace(autoRun = false) {
  S.upload.err = null; S.upload.busy = true; renderEvaluate();
  try {
    const text = await api("/api/template/trace?n=30");
    S.upload.label = "Demo Custom Judge (30 pos)"; S.upload.jsonl = text; S.upload.busy = false;
    if (autoRun) await runTraceUpload(); else renderEvaluate();
  } catch (e) { S.upload.busy = false; S.upload.err = e.message; renderEvaluate(); }
}

async function runTraceUpload() {
  S.upload.err = null;
  if (!S.upload.jsonl.trim()) { S.upload.err = "Paste or drop a JSONL trace first, or click 'Try 30-Position Sample Trace'."; return renderEvaluate(); }
  S.upload.busy = true; renderEvaluate();
  try {
    const res = await api("/api/verify/trace", { label: S.upload.label.trim() || "Custom Judge", color: S.upload.color, jsonl: S.upload.jsonl });
    S.upload.last = res; S.upload.busy = false; mergeCustomJudge(res); renderEvaluate();
  } catch (e) { S.upload.busy = false; S.upload.err = e.message; renderEvaluate(); }
}

function codeBlock(title, code) {
  const btn = h("button", { style: "font-size:.78rem;padding:.18rem .52rem", onclick: () => { navigator.clipboard?.writeText(code); btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1200); } }, "Copy");
  return h("div", { class: "card", style: "margin:0" }, h("div", { style: "display:flex;justify-content:space-between;align-items:center" }, h("strong", {}, title), btn), h("pre", {}, h("code", {}, code)));
}

function renderEvaluate() {
  const u = S.upload, base = location.origin;
  const dz = h("div", {
    class: "dropzone",
    ondragover: e => { e.preventDefault(); dz.classList.add("over"); },
    ondragleave: () => dz.classList.remove("over"),
    ondrop: async e => { e.preventDefault(); dz.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) { u.jsonl = await f.text(); u.label = f.name.replace(/\.jsonl$/i, ""); renderEvaluate(); } },
  }, h("p", { style: "margin:0 0 .45rem" }, h("strong", {}, "Drop a `.jsonl` judge trace here"), " or choose a file:"),
    h("input", { type: "file", accept: ".jsonl,.txt,.json", onchange: async e => { const f = e.target.files?.[0]; if (f) { u.jsonl = await f.text(); u.label = f.name.replace(/\.jsonl$/i, ""); renderEvaluate(); } } }));

  let summaryCard = null;
  if (u.last) {
    const r = u.last.report, j = u.last.justify;
    summaryCard = h("div", { class: "card", style: "border-color:#86efac;background:#ecfdf5" },
      h("h3", { style: "margin-top:0" }, `✓ Verified "${u.last.label}" (${u.last.matched_records} positions)`),
      h("div", { class: "kpi-grid", style: "margin:.55rem 0" },
        h("div", { class: "kpi" }, h("strong", {}, pct(r.hit?.mean)), h("span", {}, "Good top choice")),
        h("div", { class: "kpi" }, h("strong", {}, pct(r.pair?.mean)), h("span", {}, "Pairwise accuracy")),
        h("div", { class: "kpi" }, h("strong", {}, r.brier?.mean != null ? r.brier.mean.toFixed(2) : "—"), h("span", {}, "Brier score ↓")),
        h("div", { class: "kpi" }, h("strong", {}, pct1(j.replies_with_ungrounded_pct)), h("span", {}, "Replies w/ illegal moves"))
      ),
      h("div", { class: "controls", style: "margin:0" },
        h("button", { class: "primary", onclick: () => { location.hash = "leaderboard"; } }, "Compare in Leaderboard"),
        h("button", { onclick: () => { S.map.judge = u.last.judge_id; location.hash = "map"; } }, "Inspect in Failure Map"),
        h("button", { onclick: () => { S.spotlightJudge = u.last.judge_id; location.hash = `verify/${u.last.runs[0]?.id || D.positions[0].id}`; } }, "Open Boards")
      )
    );
  }

  $("#view-evaluate").replaceChildren(
    h("h1", {}, "Evaluate Your Judge & Developer API"),
    h("p", { class: "sub" }, "Upload a custom JSONL trace to overlay your model across VeriChess, or integrate directly via REST API, Python SDK, CLI, and MCP."),
    h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "1. Upload a Custom Judge Trace (.jsonl)"),
      h("div", { class: "form-grid" },
        h("label", {}, "Judge Display Label", h("input", { type: "text", value: u.label, oninput: e => { u.label = e.target.value; } })),
        h("label", {}, "Chart Colour", h("input", { type: "color", value: u.color, style: "height:38px;padding:2px", oninput: e => { u.color = e.target.value; } }))
      ),
      dz,
      h("textarea", { style: "width:100%;min-height:135px;font-family:'JetBrains Mono',monospace;font-size:.81rem", placeholder: '{"id":"pz_...","condition":"base","run":0,"scores":{"A":90,"B":40,"C":20,"D":10,"E":5},"ranking":["A","B","C","D","E"],"confidence":85,"justification":"..."}', oninput: e => { u.jsonl = e.target.value; } }, u.jsonl),
      h("div", { class: "controls", style: "margin-bottom:0" },
        h("button", { class: "primary", disabled: u.busy, onclick: runTraceUpload }, u.busy ? "Verifying …" : "Verify & Compare"),
        h("button", { disabled: u.busy, onclick: () => loadSampleTrace(true) }, "Try 30-Position Sample Trace"),
        u.err && h("span", { class: "error" }, u.err)
      ),
      summaryCard
    ),
    h("h2", {}, "2. REST API, Python SDK, CLI & MCP Server"),
    h("div", { class: "controls" },
      h("a", { href: "/docs", target: "_blank", rel: "noopener" }, h("button", { class: "primary" }, "Open Swagger API Docs (/docs)")),
      h("a", { href: "/api/report", target: "_blank", rel: "noopener" }, h("button", {}, "GET /api/report")),
      h("a", { href: "/api/positions?limit=10", target: "_blank", rel: "noopener" }, h("button", {}, "GET /api/positions"))
    ),
    h("div", { class: "api-grid" },
      codeBlock("Symbolic Rationale Check (curl)", `curl -sX POST "${base}/api/verify/rationale" \\\n  -H "Content-Type: application/json" \\\n  -d '{"fen":"6k1/3R2pp/p4p2/1p2p3/4P3/1P3P2/P1r3PP/3Q2K1 w - - 0 36","justification":"Qxe5+ wins after 36...Kh6."}'`),
      codeBlock("Live Stockfish 18 Grading (curl)", `curl -sX POST "${base}/api/verify/position" \\\n  -H "Content-Type: application/json" \\\n  -d '{"fen":"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3","uci":"f1b5"}'`),
      codeBlock("Python SDK & CLI", `pip install -e .\nverichess verify-trace data/runs/v1_gemini-3.6-flash.jsonl\n\nfrom verichess import VeriChessClient\nvc = VeriChessClient("${base}")\nprint(vc.report()["justify"])`),
      codeBlock("MCP Server (AI-Agent Ready)", `{\n  "mcpServers": {\n    "verichess": {\n      "command": "verichess",\n      "args": ["mcp", "--api", "${base}"]\n    }\n  }\n}`)
    )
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

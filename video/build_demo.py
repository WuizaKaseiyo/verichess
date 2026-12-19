#!/usr/bin/env python3
"""
Build the polished ~75-second 1080p VeriChess usage walkthrough demo video
directly against https://stevenkaseiyo-verichess.hf.space.
"""
import asyncio
import json
import pathlib
import shutil
import subprocess
import time
import edge_tts
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path("/Users/steven/.gemini/antigravity/scratch/verichess")
VID = ROOT / "video"
RAW = VID / "raw"
AUDIO = VID / "audio"
DOCS_ASSETS = ROOT / "docs" / "assets"

RAW.mkdir(parents=True, exist_ok=True)
AUDIO.mkdir(parents=True, exist_ok=True)
DOCS_ASSETS.mkdir(parents=True, exist_ok=True)

FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"
VOICE = "en-GB-RyanNeural"
RATE = "+6%"
BASE_URL = "https://stevenkaseiyo-verichess.hf.space"

BEATS = [
    {
        "id": "01_overview_v4",
        "chapter": "1 · Overview",
        "text": (
            "VeriChess verifies LLM judges against Stockfish 18 and formal chess rules. "
            "On Overview, an interactive board sits beside a two-bar oracle check, "
            "exposing Gemini's blunder and illegal move Kh6, versus Opus's verified pass on the same position."
        ),
    },
    {
        "id": "02_inline_check_v4",
        "chapter": "2 · Live Rationale Check",
        "text": (
            "Click Edit to check any explanation in place. "
            "Adding an illegal move like Queen to a1 immediately flags it in red."
        ),
    },
    {
        "id": "03_compare_perturb_v4",
        "chapter": "3 · Judges & Prompts",
        "text": (
            "Switch prompting conditions like Colours swapped or Engine continuation right on the board, "
            "or expand the drawer below to compare all five judges across every candidate move."
        ),
    },
    {
        "id": "04_live_tools_v4",
        "chapter": "4 · Live Stockfish & BYOK",
        "text": (
            "Paste any custom FEN to grade a move live with Stockfish 18, here playing Bishop to b5, "
            "then pick a provider and model to test any LLM live with your browser-only API key."
        ),
    },
    {
        "id": "05_leaderboard_map_v4",
        "chapter": "5 · Leaderboard & Failure Map",
        "text": (
            "Leaderboard opens with a plain-English metric guide above all four verification dimensions and calibration curves, "
            "with the seven-thousand-move Failure Map folded neatly below to filter praised blunders."
        ),
    },
    {
        "id": "06_evaluate_api_v4",
        "chapter": "6 · Evaluate & API",
        "text": (
            "In Evaluate and API, upload a JSONL trace or load our thirty-position sample to overlay a new judge across every view, "
            "or integrate via REST, Python SDK, CLI, and MCP."
        ),
    },
    {
        "id": "07_outro_v4",
        "chapter": "",
        "text": (
            "Try VeriChess live on Hugging Face Spaces, or explore the code and data on GitHub."
        ),
    },
]


def ffprobe_duration(path: pathlib.Path) -> float:
    out = subprocess.check_output(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
        text=True,
    ).strip()
    return float(out)


async def generate_audio():
    print(f"Generating crisp British neural voiceover ({VOICE}, {RATE})...")
    total = 0.0
    for b in BEATS:
        mp3 = AUDIO / f"{b['id']}.mp3"
        if not mp3.exists():
            comm = edge_tts.Communicate(b["text"], VOICE, rate=RATE)
            await comm.save(str(mp3))
        b["dur"] = ffprobe_duration(mp3)
        total += b["dur"]
        print(f"  {b['id']}: {b['dur']:.2f}s")
    print(f"Total narration audio: {total:.1f}s")


OVERLAY_JS = r"""
(() => {
  if (document.getElementById('vc-demo-ui')) return;
  const st = document.createElement('style');
  st.textContent = `
    #vc-demo-ui { position:fixed; inset:0; z-index:99999; pointer-events:none; font-family:'Inter',-apple-system,sans-serif; }
    #vc-title {
      position:absolute; inset:0;
      background:radial-gradient(circle at 50% 42%, #1d5d4a 0%, #144335 55%, #0e2f25 100%);
      color:#f7f6f2; display:flex; flex-direction:column; align-items:center; justify-content:center;
      gap:18px; opacity:0; transition:opacity .45s ease; text-align:center; padding:48px;
    }
    #vc-title.on { opacity:1; }
    #vc-title .logo-wrap {
      display:flex; align-items:center; justify-content:center; gap:20px;
    }
    #vc-title .logo-badge {
      width:74px; height:74px; border-radius:18px;
      background:rgba(255,255,255,.12); border:1.5px solid rgba(255,255,255,.22);
      display:grid; place-items:center; box-shadow:0 10px 30px rgba(0,0,0,.18);
    }
    #vc-title .logo-badge img { width:48px; height:48px; }
    #vc-title h1 {
      font-family:'Newsreader',Georgia,serif; font-size:88px; font-weight:700; margin:0;
      letter-spacing:-.025em; line-height:1; color:#ffffff;
    }
    #vc-title .url {
      margin-top:8px; font-family:'JetBrains Mono',monospace; font-size:19px; color:#e6f2ed;
      background:rgba(0,0,0,.22); border:1px solid rgba(255,255,255,.2); padding:9px 22px; border-radius:999px;
    }
    #vc-pill {
      position:absolute; right:20px; top:14px;
      background:rgba(23,76,60,.94); color:#fff; border:1px solid rgba(255,255,255,.18);
      padding:5px 14px; border-radius:999px; font-size:13px; font-weight:600;
      box-shadow:0 4px 14px rgba(0,0,0,.15); opacity:0; transition:opacity .25s ease;
    }
    #vc-pill.on { opacity:1; }
    .vc-ring {
      outline:2.5px solid #174c3c !important; outline-offset:4px; border-radius:10px;
      box-shadow:0 0 0 8px rgba(23,76,60,.14) !important; transition:all .25s ease;
    }
    #vc-callout-svg {
      position:fixed; inset:0; width:100vw; height:100vh; pointer-events:none; z-index:99998;
      opacity:0; transition:opacity .24s ease;
    }
    #vc-callout-svg.on { opacity:1; }
    #vc-callout-box {
      position:fixed; z-index:99999; pointer-events:none;
      background:#ffffff; color:#18201d; border:2px solid #174c3c; border-radius:10px;
      padding:7px 11px; max-width:215px;
      box-shadow:0 8px 24px rgba(16,55,43,.16);
      opacity:0; transform:translateY(4px);
      transition:opacity .24s ease, transform .24s ease;
    }
    #vc-callout-box.on { opacity:1; transform:translateY(0); }
    #vc-callout-box strong {
      display:block; font-size:13px; font-weight:700; color:#174c3c; line-height:1.25; margin-bottom:2px;
    }
    #vc-callout-box span {
      display:block; font-size:11.5px; color:#47544f; line-height:1.3;
    }
    #vc-cursor {
      position:fixed; left:-40px; top:-40px; width:22px; height:22px; z-index:100001;
      opacity:0; transition:left .36s cubic-bezier(.22,1,.36,1), top .36s cubic-bezier(.22,1,.36,1), opacity .2s ease, transform .12s ease;
      filter:drop-shadow(0 2px 5px rgba(0,0,0,.28));
    }
    #vc-cursor.on { opacity:1; }
    #vc-cursor.down { transform:scale(.84); }
    .vc-ripple {
      position:fixed; width:28px; height:28px; border-radius:50%;
      border:2.5px solid #174c3c; background:rgba(23,76,60,.18);
      transform:translate(-50%,-50%) scale(.3); opacity:.9; pointer-events:none; z-index:100000;
      animation:vc-pop .48s ease-out forwards;
    }
    @keyframes vc-pop {
      to { transform:translate(-50%,-50%) scale(2.1); opacity:0; }
    }
  `;
  document.head.appendChild(st);
  const d = document.createElement('div');
  d.id = 'vc-demo-ui';
  d.innerHTML = `
    <div id="vc-title">
      <div class="logo-wrap">
        <div class="logo-badge"><img src="/pieces/wN.svg" alt=""></div>
        <h1>VeriChess</h1>
      </div>
      <div class="url" style="display:none"></div>
    </div>
    <div id="vc-pill"></div>
    <svg id="vc-callout-svg" viewBox="0 0 1600 900">
      <defs>
        <marker id="vc-arr" markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto">
          <path d="M0,0.5 L8.5,4.5 L0,8.5 Z" fill="#174c3c"/>
        </marker>
      </defs>
      <path id="vc-callout-path" d="" fill="none" stroke="#174c3c" stroke-width="2.6" stroke-linecap="round" marker-end="url(#vc-arr)"/>
    </svg>
    <div id="vc-callout-box"><strong></strong><span></span></div>
    <svg id="vc-cursor" viewBox="0 0 24 24">
      <path d="M4 2 L20 12 L12.8 13.6 L15.8 20.5 L13.2 21.6 L10.2 14.8 L4.8 19.2 Z" fill="#18201d" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>
  `;
  document.body.appendChild(d);
})();
"""


def inject(pg):
    pg.evaluate(OVERLAY_JS)


def show_card(pg, title="VeriChess", url=""):
    pg.evaluate(
        """([t,u])=>{
            const el = document.querySelector('#vc-title');
            el.querySelector('h1').textContent = t;
            const ue = el.querySelector('.url');
            if(u){ ue.textContent = u; ue.style.display='block'; } else { ue.style.display='none'; }
            el.classList.add('on');
        }""",
        [title, url],
    )


def hide_card(pg):
    pg.evaluate("document.querySelector('#vc-title')?.classList.remove('on')")


def set_pill(pg, label):
    pg.evaluate(
        """t=>{
            const el = document.querySelector('#vc-pill');
            if(!el) return;
            if(!t){ el.classList.remove('on'); return; }
            el.textContent = t; el.classList.add('on');
        }""",
        label,
    )


def ring(pg, selector=None, title="", desc="", side="top"):
    pg.evaluate(
        """([sel, title, desc, side])=>{
            document.querySelectorAll('.vc-ring').forEach(e=>e.classList.remove('vc-ring'));
            const box = document.getElementById('vc-callout-box');
            const svg = document.getElementById('vc-callout-svg');
            const path = document.getElementById('vc-callout-path');
            if(!sel){
                box?.classList.remove('on');
                svg?.classList.remove('on');
                return;
            }
            const e = document.querySelector(sel);
            if(!e) return;
            e.classList.add('vc-ring');
            if(!title || !box || !svg || !path){
                box?.classList.remove('on');
                svg?.classList.remove('on');
                return;
            }
            box.querySelector('strong').textContent = title;
            box.querySelector('span').textContent = desc || '';
            box.style.left = '-9999px';
            box.style.top = '-9999px';
            box.classList.add('on');
            const r = e.getBoundingClientRect();
            const bw = box.offsetWidth || 210;
            const bh = box.offsetHeight || 52;
            const vw = window.innerWidth, vh = window.innerHeight;
            const gap = 24;
            const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

            // Pick best side if requested side doesn't fit cleanly
            let s = side;
            if (s === 'left' && r.left - gap - bw < 14) s = 'top';
            if (s === 'right' && r.right + gap + bw > vw - 14) s = 'top';
            if (s === 'top' && r.top - gap - bh < 64) s = (r.bottom + gap + bh < vh - 14) ? 'bottom' : 'right';
            if (s === 'bottom' && r.bottom + gap + bh > vh - 14) s = (r.top - gap - bh > 64) ? 'top' : 'right';

            let bx, by, x1, y1, x2, y2, cx, cy;
            if (s === 'left') {
                bx = clamp(r.left - gap - bw, 14, vw - bw - 14);
                by = clamp(r.top + r.height * 0.36 - bh / 2, 70, vh - bh - 16);
                x1 = bx + bw + 2; y1 = by + bh / 2;
                x2 = r.left - 8; y2 = clamp(by + bh / 2, r.top + 18, r.bottom - 18);
                cx = (x1 + x2) / 2; cy = y1;
            } else if (s === 'right') {
                bx = clamp(r.right + gap, 14, vw - bw - 14);
                by = clamp(r.top + r.height * 0.36 - bh / 2, 70, vh - bh - 16);
                x1 = bx - 2; y1 = by + bh / 2;
                x2 = r.right + 8; y2 = clamp(by + bh / 2, r.top + 18, r.bottom - 18);
                cx = (x1 + x2) / 2; cy = y1;
            } else if (s === 'bottom') {
                bx = clamp(r.left + r.width / 2 - bw / 2, 14, vw - bw - 14);
                by = clamp(r.bottom + gap, 70, vh - bh - 16);
                x1 = bx + bw / 2; y1 = by - 2;
                x2 = clamp(x1, r.left + 20, r.right - 20); y2 = r.bottom + 8;
                cx = x1; cy = (y1 + y2) / 2;
            } else { // top
                bx = clamp(r.left + r.width / 2 - bw / 2, 14, vw - bw - 14);
                by = clamp(r.top - gap - bh, 66, vh - bh - 16);
                x1 = bx + bw / 2; y1 = by + bh + 2;
                x2 = clamp(x1, r.left + 20, r.right - 20); y2 = r.top - 8;
                cx = x1; cy = (y1 + y2) / 2;
            }
            box.style.left = Math.round(bx) + 'px';
            box.style.top = Math.round(by) + 'px';
            path.setAttribute('d', `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
            svg.classList.add('on');
        }""",
        [selector, title, desc, side],
    )


def hide_cursor(pg):
    pg.evaluate("document.querySelector('#vc-cursor')?.classList.remove('on')")


def move_and_click(pg, locator, wait_after=220):
    box = locator.bounding_box()
    if box:
        cx = box["x"] + box["width"] / 2
        cy = box["y"] + box["height"] / 2
        pg.evaluate(
            """([x,y])=>{
                const c = document.querySelector('#vc-cursor');
                if(!c) return;
                c.classList.add('on');
                c.style.left = x + 'px';
                c.style.top = y + 'px';
            }""",
            [cx, cy],
        )
        pg.wait_for_timeout(340)
        pg.evaluate(
            """([x,y])=>{
                const c = document.querySelector('#vc-cursor');
                if(c) c.classList.add('down');
                const r = document.createElement('div');
                r.className = 'vc-ripple';
                r.style.left = x + 'px'; r.style.top = y + 'px';
                document.getElementById('vc-demo-ui')?.appendChild(r);
                setTimeout(()=>{ c?.classList.remove('down'); r.remove(); }, 460);
            }""",
            [cx, cy],
        )
        pg.wait_for_timeout(90)
    locator.click()
    if wait_after:
        pg.wait_for_timeout(wait_after)


def scroll_to_el(pg, selector, offset=76):
    pg.evaluate(
        """([sel, off])=>{
            const el = document.querySelector(sel);
            if(!el) return;
            const y = el.getBoundingClientRect().top + window.scrollY - off;
            window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
        }""",
        [selector, offset],
    )


def record_video():
    for old in RAW.glob("*.webm"):
        old.unlink()

    beat_map = {b["id"]: b for b in BEATS}
    timeline = []

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True, args=["--force-device-scale-factor=1"])
        ctx = browser.new_context(
            viewport={"width": 1600, "height": 900},
            device_scale_factor=1,
            record_video_dir=str(RAW),
            record_video_size={"width": 1600, "height": 900},
        )
        t0 = time.monotonic()
        pg = ctx.new_page()

        def mark_beat(bid):
            now = round(time.monotonic() - t0, 3)
            b = beat_map[bid]
            timeline.append({"id": bid, "start": now, "dur": b["dur"], "text": b["text"]})
            set_pill(pg, b["chapter"])
            return now, b["dur"]

        def hold_until(start_t, total_sec):
            elapsed = time.monotonic() - t0 - start_t
            rem = total_sec - elapsed
            if rem > 0:
                pg.wait_for_timeout(int(rem * 1000))

        pg.goto(BASE_URL, wait_until="networkidle", timeout=60000)
        pg.wait_for_selector(".io-snippet-wrap .unplayable", timeout=30000)
        inject(pg)
        # Clean minimalist opening card: ONLY "VeriChess" + chess knight mark!
        show_card(pg, "VeriChess", "")
        pg.wait_for_timeout(350)

        # ---- BEAT 01: Minimalist "VeriChess" title -> Overview Big Board & Oracle Check -> Opus Pass ----
        s, dur = mark_beat("01_overview_v4")
        set_pill(pg, "")
        pg.wait_for_timeout(2100)
        hide_card(pg)
        pg.wait_for_timeout(450)
        set_pill(pg, beat_map["01_overview_v4"]["chapter"])
        ring(pg, ".io-col-in", "Interactive Board", "Browse 300 positions or drag any piece", "left")
        pg.wait_for_timeout(2500)
        ring(pg, ".meter-list", "Oracle Check", "Judge score & confidence vs. Stockfish 18", "right")
        pg.wait_for_timeout(3600)
        ring(pg, None)
        move_and_click(pg, pg.locator(".try-chip", has_text="Correct pass"), wait_after=500)
        ring(pg, ".io-card", "Verified Pass", "Opus 5.5 picks best move Rxf7+ (0 loss)", "right")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 02: Back to Blunder -> Edit rationale + add direct illegal move Qa1+ -> Check ----
        move_and_click(pg, pg.locator(".try-chip", has_text="Overconfident blunder"), wait_after=350)
        s, dur = mark_beat("02_inline_check_v4")
        move_and_click(pg, pg.locator(".io-snippet-actions button", has_text="Edit"), wait_after=400)
        ta = pg.locator(".io-edit-area")
        ta.fill(ta.input_value().rstrip() + " Also Qa1+ wins immediately.")
        pg.wait_for_timeout(850)
        move_and_click(pg, pg.locator(".io-card button.primary", has_text="Check"), wait_after=800)
        pg.wait_for_selector(".io-snippet-wrap .unplayable", timeout=15000)
        ring(pg, ".io-snippet-wrap", "Illegal Moves Flagged", "Kh6 & Qa1 caught instantly by chess rules", "right")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 03: Switch to pz_rDgd5 (has all 5 conditions!) -> Prompt perturbations -> 5-judge strips ----
        move_and_click(pg, pg.locator(".try-chip", has_text="Self-contradiction"), wait_after=300)
        s, dur = mark_beat("03_compare_perturb_v4")
        sel = pg.locator(".ov-prompt-inline select")
        ring(pg, ".ov-prompt-inline", "Prompt Perturbations", "Switch to colour-swap or engine lines", "top")
        pg.wait_for_timeout(550)
        sel.select_option("mirror")
        pg.wait_for_timeout(1950)
        sel.select_option("pv")
        pg.wait_for_timeout(1450)
        ring(pg, None)
        move_and_click(pg, pg.locator("summary", has_text="Compare all"), wait_after=250)
        pg.wait_for_selector("table.moves", timeout=10000)
        scroll_to_el(pg, ".ov-folds details", offset=76)
        pg.wait_for_timeout(550)
        ring(pg, "table.moves", "5-Judge Comparison", "All 5 judges' scores vs. Stockfish bar", "right")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 04: Close Beat 3 drawer -> Custom FEN -> play Bb5 live Stockfish 18 -> BYOK dropdown ----
        pg.locator("summary", has_text="Compare all").click()
        pg.wait_for_timeout(120)
        pg.locator("summary", has_text="Test your own model").click()
        pg.wait_for_timeout(120)
        pg.locator(".ov-folds button.tab-btn", has_text="Custom FEN / PGN").click()
        pg.wait_for_selector("#load", timeout=10000)
        scroll_to_el(pg, ".ov-folds details:last-child", offset=160)
        pg.wait_for_timeout(200)
        s, dur = mark_beat("04_live_tools_v4")
        pg.locator("#load").fill("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3")
        pg.wait_for_timeout(200)
        move_and_click(pg, pg.locator(".ov-folds button.primary", has_text="Load board"), wait_after=150)
        pg.wait_for_selector("h2:has-text('Drag a piece to score a move')", timeout=15000)
        pg.wait_for_timeout(200)
        move_and_click(pg, pg.locator("[data-sq='f1']"), wait_after=120)
        pg.wait_for_selector(".sq.target", timeout=15000)
        move_and_click(pg, pg.locator("[data-sq='b5']"), wait_after=150)
        pg.wait_for_selector(".ov-head-row:has-text('Custom live position')", timeout=30000)
        pg.wait_for_timeout(250)
        scroll_to_el(pg, ".ov-folds details:last-child", offset=110)
        pg.wait_for_timeout(350)
        ring(pg, ".ov-folds .tool-panel", "BYOK Live Model Test", "Pick provider & model; key stays in browser", "right")
        pg.locator("select[aria-label='Provider']").select_option("openai")
        pg.wait_for_timeout(550)
        pg.locator("select[aria-label='Model ID']").select_option("gpt-4o")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 05: Leaderboard (Metric Guide + Table + Charts + Folded Failure Map w/ Sacrifice filter) ----
        pg.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        pg.wait_for_timeout(150)
        move_and_click(pg, pg.locator(".nav-links a[data-view='leaderboard']"), wait_after=350)
        pg.wait_for_selector(".metric-guide", timeout=15000)
        s, dur = mark_beat("05_leaderboard_map_v4")
        ring(pg, ".metric-guide", "Plain-English Guide", "Explains every metric column clearly", "top")
        pg.wait_for_timeout(2800)
        ring(pg, None)
        pg.evaluate("window.scrollBy({top: 460, behavior: 'smooth'})")
        pg.wait_for_timeout(1900)
        move_and_click(pg, pg.locator("#failure-map-fold summary"), wait_after=300)
        pg.wait_for_selector("#failure-map-fold svg", timeout=15000)
        scroll_to_el(pg, "#failure-map-fold", offset=76)
        pg.wait_for_timeout(500)
        pg.locator("#failure-map-fold select").nth(1).select_option("sacrifice")
        pg.wait_for_timeout(350)
        ring(pg, "#failure-map-fold", "Failure Map (7,475 Moves)", "Filter sacrifices to isolate praised blunders", "right")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 06: Evaluate & API (30-pos Sample Trace + tabbed code box) ----
        pg.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        pg.wait_for_timeout(150)
        move_and_click(pg, pg.locator(".nav-links a[data-view='evaluate']"), wait_after=350)
        pg.wait_for_selector("#view-evaluate button", timeout=15000)
        s, dur = mark_beat("06_evaluate_api_v4")
        move_and_click(pg, pg.locator("button", has_text="Load sample"), wait_after=400)
        pg.wait_for_selector("#custom-banner:not([hidden])", timeout=15000)
        pg.wait_for_timeout(600)
        ring(pg, "#custom-banner", "Custom Judge Overlaid", "Your uploaded judge appears in all 3 views", "bottom")
        pg.wait_for_timeout(2400)
        ring(pg, None)
        scroll_to_el(pg, ".code-tabs", offset=110)
        pg.wait_for_timeout(600)
        ring(pg, ".code-tabs", "Developer & Agent APIs", "REST · Python SDK · CLI · MCP server", "top")
        move_and_click(pg, pg.locator(".code-tabs-bar button[role='tab']", has_text="Python & CLI"), wait_after=900)
        move_and_click(pg, pg.locator(".code-tabs-bar button[role='tab']", has_text="MCP"), wait_after=400)
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 07: Clean Minimalist Emerald Outro ----
        hide_cursor(pg)
        set_pill(pg, "")
        show_card(pg, "VeriChess", "stevenkaseiyo-verichess.hf.space  ·  github.com/WuizaKaseiyo/verichess")
        s, dur = mark_beat("07_outro_v4")
        hold_until(s, dur + 1.0)

        video_path = pg.video.path()
        wall_total = time.monotonic() - t0
        pg.close()
        ctx.close()
        browser.close()

    return pathlib.Path(video_path), timeline, wall_total


def fmt_ts(sec: float, vtt=False) -> str:
    ms = int(round(sec * 1000))
    h, m, s, rem = ms // 3600000, (ms % 3600000) // 60000, (ms % 60000) // 1000, ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d}{'.' if vtt else ','}{rem:03d}"


def build_outputs(raw_webm: pathlib.Path, timeline, wall_total: float):
    raw_total = ffprobe_duration(raw_webm)
    # Playwright's WebM timestamps stretch linearly vs. wall time (~1.05x).
    # Rescale video PTS by (wall_total / raw_total) so every beat stays frame-exact to <0.1s!
    pts_scale = wall_total / raw_total if raw_total > 0 else 1.0
    trim_wall = max(0.0, timeline[0]["start"] - 0.15)
    shifted = [
        {**it, "start": round(max(0.0, it["start"] - trim_wall), 3)}
        for it in timeline
    ]
    out_dur = max(1.0, wall_total - trim_wall)
    print(f"Sync calibrated: wall={wall_total:.2f}s, webm={raw_total:.2f}s, pts_scale={pts_scale:.5f}, trim={trim_wall:.2f}s, out={out_dur:.2f}s")
    (VID / "timeline.json").write_text(json.dumps(shifted, indent=2))

    # Compact 1-line subtitle cues (max ~9 words per cue so CC never covers the UI!)
    srt_lines, vtt_lines = [], ["WEBVTT", ""]
    idx = 1
    for item in shifted:
        words = item["text"].split()
        chunks = [" ".join(words[i:i + 9]) for i in range(0, len(words), 9)]
        total_chars = sum(len(c) for c in chunks)
        cur = item["start"]
        for c in chunks:
            seg_dur = item["dur"] * (len(c) / max(1, total_chars))
            end = cur + seg_dur
            srt_lines.append(f"{idx}\n{fmt_ts(cur, False)} --> {fmt_ts(end, False)}\n{c}\n")
            vtt_lines.append(f"{fmt_ts(cur, True)} --> {fmt_ts(end, True)}\n{c}\n")
            cur = end
            idx += 1
    (VID / "VeriChess-demo.srt").write_text("\n".join(srt_lines))
    (DOCS_ASSETS / "verichess-demo.vtt").write_text("\n".join(vtt_lines))

    out_mp4 = VID / "VeriChess-demo.mp4"
    inputs = ["-i", str(raw_webm)]
    filter_parts, mix_labels = [], []
    for i, item in enumerate(shifted, start=1):
        mp3 = AUDIO / f"{item['id']}.mp3"
        inputs.extend(["-i", str(mp3)])
        delay_ms = max(0, int(round(item["start"] * 1000)))
        filter_parts.append(f"[{i}:a]adelay={delay_ms}|{delay_ms},volume=1.15[a{i}]")
        mix_labels.append(f"[a{i}]")

    fade_st = max(0.0, out_dur - 0.65)
    fc = (
        f"[0:v]setpts=PTS*{pts_scale:.6f},trim=start={trim_wall:.3f},setpts=PTS-STARTPTS,"
        f"scale=1920:1080:flags=lanczos,fade=t=in:st=0:d=0.35,fade=t=out:st={fade_st:.2f}:d=0.60[vout];"
        + ";".join(filter_parts)
        + f";{''.join(mix_labels)}amix=inputs={len(shifted)}:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=4[aout]"
    )
    subprocess.run(
        [
            FFMPEG, "-y", *inputs,
            "-filter_complex", fc,
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "20",
            "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "192k",
            "-movflags", "+faststart", "-shortest",
            str(out_mp4),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )
    shutil.copy2(out_mp4, DOCS_ASSETS / "verichess-demo.mp4")
    # Extract crisp Overview poster at t=4.2s
    subprocess.run(
        [FFMPEG, "-y", "-ss", "4.2", "-i", str(out_mp4), "-frames:v", "1", "-q:v", "2", str(DOCS_ASSETS / "video-poster.jpg")],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    dur = ffprobe_duration(out_mp4)
    size_mb = out_mp4.stat().st_size / (1024 * 1024)
    print(f"DONE: {out_mp4} ({dur:.1f}s, {size_mb:.2f} MB)")


def main():
    asyncio.run(generate_audio())
    raw_webm, timeline, wall_total = record_video()
    build_outputs(raw_webm, timeline, wall_total)


if __name__ == "__main__":
    main()

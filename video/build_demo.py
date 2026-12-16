#!/usr/bin/env python3
"""
Build the VeriChess 1080p narrated usage walkthrough demo video directly against
the live Hugging Face Space (https://stevenkaseiyo-verichess.hf.space).

Outputs:
  - video/VeriChess-demo.mp4   (1920x1080 H.264/AAC, faststart)
  - video/VeriChess-demo.srt   (SubRip subtitles)
  - docs/assets/verichess-demo.mp4
  - docs/assets/verichess-demo.vtt
  - docs/assets/video-poster.jpg
"""
import asyncio
import json
import os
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
RATE = "+4%"
BASE_URL = "https://stevenkaseiyo-verichess.hf.space"

BEATS = [
    {
        "id": "01_intro",
        "chapter": "Overview",
        "text": (
            "Meet VeriChess, an open-source platform for verifying whether LLM judges are genuinely reliable, "
            "using Stockfish 18 as a graded oracle and python-chess to check rationales."
        ),
    },
    {
        "id": "02_overview_io",
        "chapter": "1 · Input & Output",
        "text": (
            "On the Overview page, an Input panel pairs a chess position and five candidate moves with a judge's pick and stated confidence. "
            "On the right, Verified Output exposes a ninety-five-point blunder at one hundred percent confidence, and flags an illegal move, Kh6. "
            "Click another preset to compare Opus's verified pass on the exact same board."
        ),
    },
    {
        "id": "03_inline_edit",
        "chapter": "2 · Live Rationale Check",
        "text": (
            "You can also verify any explanation directly on the landing page. "
            "Click Edit rationale live, add an impossible move such as Queen to a1, and run python-chess verification in place. "
            "Legal moves highlight in green, while illegal moves are underlined in red."
        ),
    },
    {
        "id": "04_verify_board",
        "chapter": "3 · Verify Board",
        "text": (
            "Click Compare all five judges to open Verify Board. "
            "Each row aligns all five models' scores against Stockfish 18's ground-truth bar, with worst failures spotlighted first underneath."
        ),
    },
    {
        "id": "05_perturbations",
        "chapter": "3 · Perturbation Probes",
        "text": (
            "To test whether a judge is robust to equivalent prompts, switch the condition selector, "
            "for example to Colours swapped or With engine continuation, and observe how verdicts change."
        ),
    },
    {
        "id": "06_live_tools",
        "chapter": "4 · Custom FEN & BYOK",
        "text": (
            "Three inline tools extend verification beyond the benchmark. "
            "Open Load Custom FEN or PGN to grade any custom position live with Stockfish 18, "
            "or open Test Live Model to enter your own API key, kept strictly in browser memory, and verify any external LLM on the spot."
        ),
    },
    {
        "id": "07_failure_map",
        "chapter": "5 · Failure Map",
        "text": (
            "For macro triage, open Failure Map, plotting over seven thousand scored moves by engine loss against judge score. "
            "Filter to sacrifices to isolate praised blunders in the upper-right corner, and click any dot to jump straight to its board."
        ),
    },
    {
        "id": "08_leaderboard",
        "chapter": "6 · Leaderboard",
        "text": (
            "Leaderboard reports all four verification dimensions with ninety-five percent bootstrap intervals, "
            "blunder-severity and calibration curves, and collapsible breakdowns for rationales, rerun-floor perturbations, and oracle stability."
        ),
    },
    {
        "id": "09_evaluate_api",
        "chapter": "7 · Evaluate & API",
        "text": (
            "Finally, in Evaluate and API, upload a custom JSONL trace, or click Try thirty-position sample trace, "
            "to compute four-dimensional metrics and overlay your model across every view. "
            "Everything is also exposed through documented REST endpoints, a Python CLI and SDK, and a stdio MCP server."
        ),
    },
    {
        "id": "10_outro",
        "chapter": "VeriChess",
        "text": (
            "Try VeriChess live on Hugging Face Spaces, or explore the code, benchmark data, and all six thousand raw judge replies on GitHub."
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
    print(f"Checking/generating British neural voiceover ({VOICE})...")
    for b in BEATS:
        mp3 = AUDIO / f"{b['id']}.mp3"
        if not mp3.exists():
            comm = edge_tts.Communicate(b["text"], VOICE, rate=RATE)
            await comm.save(str(mp3))
        b["dur"] = ffprobe_duration(mp3)
        print(f"  {b['id']}: {b['dur']:.2f}s")


OVERLAY_JS = r"""
(() => {
  if (document.getElementById('vc-demo-ui')) return;
  const st = document.createElement('style');
  st.textContent = `
    #vc-demo-ui { position:fixed; inset:0; z-index:99999; pointer-events:none; font-family:'Inter',-apple-system,sans-serif; }
    #vc-title {
      position:absolute; inset:0; background:linear-gradient(135deg,#10372b 0%,#174c3c 60%,#1c5b48 100%);
      color:#f7f6f2; display:flex; flex-direction:column; align-items:center; justify-content:center;
      gap:16px; opacity:0; transition:opacity .45s ease; text-align:center; padding:48px;
    }
    #vc-title.on { opacity:1; }
    #vc-title .kicker {
      font-family:'JetBrains Mono',monospace; font-size:16px; letter-spacing:.12em; text-transform:uppercase;
      color:#b8e1d2; background:rgba(255,255,255,.1); padding:6px 16px; border-radius:999px;
    }
    #vc-title h1 {
      font-family:'Newsreader',Georgia,serif; font-size:78px; font-weight:700; margin:0; letter-spacing:-.02em;
    }
    #vc-title p { font-size:28px; margin:0; color:#e4efe9; max-width:980px; line-height:1.4; }
    #vc-title .url {
      margin-top:12px; font-family:'JetBrains Mono',monospace; font-size:21px; color:#fff;
      background:rgba(0,0,0,.22); border:1px solid rgba(255,255,255,.22); padding:10px 22px; border-radius:10px;
    }
    #vc-pill {
      position:absolute; right:26px; bottom:24px;
      background:rgba(23,76,60,.92); color:#fff; border:1px solid rgba(255,255,255,.18);
      padding:8px 16px; border-radius:999px; font-size:16px; font-weight:600;
      box-shadow:0 6px 20px rgba(0,0,0,.18); opacity:0; transition:opacity .3s ease;
    }
    #vc-pill.on { opacity:1; }
    .vc-ring {
      outline:3px solid #174c3c !important; outline-offset:4px; border-radius:8px;
      box-shadow:0 0 0 8px rgba(23,76,60,.18) !important; transition:all .25s ease;
    }
  `;
  document.head.appendChild(st);
  const d = document.createElement('div');
  d.id = 'vc-demo-ui';
  d.innerHTML = `<div id="vc-title"><div class="kicker"></div><h1></h1><p></p><div class="url" style="display:none"></div></div><div id="vc-pill"></div>`;
  document.body.appendChild(d);
})();
"""


def inject(pg):
    pg.evaluate(OVERLAY_JS)


def show_card(pg, kicker, title, sub, url=""):
    pg.evaluate(
        """([k,t,s,u])=>{
            const el = document.querySelector('#vc-title');
            el.querySelector('.kicker').textContent = k;
            el.querySelector('h1').textContent = t;
            el.querySelector('p').textContent = s;
            const ue = el.querySelector('.url');
            if(u){ ue.textContent = u; ue.style.display='block'; } else { ue.style.display='none'; }
            el.classList.add('on');
        }""",
        [kicker, title, sub, url],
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


def ring(pg, selector=None):
    pg.evaluate(
        """sel=>{
            document.querySelectorAll('.vc-ring').forEach(e=>e.classList.remove('vc-ring'));
            if(!sel) return;
            const e = document.querySelector(sel);
            if(e) e.classList.add('vc-ring');
        }""",
        selector,
    )


def record_video():
    # Clean old raw webms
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
            record_video_size={"width": 1920, "height": 1080},
        )
        pg = ctx.new_page()
        t0 = time.monotonic()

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

        # Load live site first, keep emerald title card over it while warming up
        pg.goto(BASE_URL, wait_until="networkidle", timeout=60000)
        pg.wait_for_selector(".io-quote .tok-grounded", timeout=30000)
        inject(pg)
        show_card(
            pg,
            "System Demonstration",
            "VeriChess",
            "Chess as a Verifiable Testbed for LLM-as-a-Judge",
            "stevenkaseiyo-verichess.hf.space",
        )
        pg.wait_for_timeout(400)

        # ---- BEAT 01: Intro title card -> reveal clean Overview ----
        s, dur = mark_beat("01_intro")
        set_pill(pg, "")
        pg.wait_for_timeout(2600)
        hide_card(pg)
        pg.wait_for_timeout(500)
        set_pill(pg, beat_map["01_intro"]["chapter"])
        # Save clean poster frame right here!
        pg.screenshot(path=str(DOCS_ASSETS / "video-poster.jpg"), type="jpeg", quality=92)
        hold_until(s, dur + 0.55)

        # ---- BEAT 02: Overview Input | Verified Output + switch to Opus Pass ----
        s, dur = mark_beat("02_overview_io")
        ring(pg, ".io-col-in")
        pg.wait_for_timeout(3200)
        ring(pg, ".io-card > .io-col:nth-child(2)")
        pg.wait_for_timeout(4800)
        ring(pg, None)
        # Click Opus: Verified Pass (Same Board)
        pg.locator(".try-chip", has_text="Opus: Verified Pass").click()
        pg.wait_for_timeout(1200)
        ring(pg, ".io-card")
        hold_until(s, dur + 0.65)
        ring(pg, None)

        # ---- BEAT 03: Switch back to Gemini, Edit rationale live + run python-chess ----
        pg.locator(".try-chip", has_text="Gemini: 100% Blunder").click()
        pg.wait_for_timeout(700)
        s, dur = mark_beat("03_inline_edit")
        pg.locator("a", has_text="Edit rationale live").click()
        pg.wait_for_timeout(900)
        ta = pg.locator(".io-edit-area")
        cur_txt = ta.input_value()
        new_txt = cur_txt.rstrip() + " White could also try Qa1+."
        ta.fill(new_txt)
        pg.wait_for_timeout(1400)
        pg.locator("button", has_text="Run python-chess Check").click()
        pg.wait_for_selector(".io-quote .unplayable", timeout=15000)
        pg.wait_for_timeout(900)
        ring(pg, ".io-quote")
        hold_until(s, dur + 0.65)
        ring(pg, None)

        # ---- BEAT 04: Jump to Verify Board (Compare all 5 judges) ----
        pg.locator("a", has_text="Compare all 5 judges").click()
        pg.wait_for_selector("table.moves", timeout=15000)
        pg.wait_for_timeout(500)
        inject(pg)
        s, dur = mark_beat("04_verify_board")
        ring(pg, "table.moves")
        pg.wait_for_timeout(3400)
        ring(pg, None)
        pg.evaluate("window.scrollBy({top: 340, behavior: 'smooth'})")
        pg.wait_for_timeout(2000)
        hold_until(s, dur + 0.55)

        # ---- BEAT 05: Perturbation selector (Colours swapped -> With engine continuation) ----
        pg.evaluate("window.scrollTo({top: 0, behavior: 'smooth'})")
        pg.wait_for_timeout(500)
        s, dur = mark_beat("05_perturbations")
        # Find condition select
        pg.evaluate("""() => {
            const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'mirror'));
            if (s) s.classList.add('vc-ring');
        }""")
        pg.wait_for_timeout(1400)
        pg.evaluate("""() => {
            const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'mirror'));
            if (s) { s.value = 'mirror'; s.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        pg.wait_for_timeout(3200)
        pg.evaluate("""() => {
            const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'pv'));
            if (s) { s.value = 'pv'; s.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        pg.wait_for_timeout(1600)
        hold_until(s, dur + 0.55)
        ring(pg, None)

        # ---- BEAT 06: Live tools (Load Custom FEN -> play Bb5 live with Stockfish 18 -> BYOK opens automatically!) ----
        s, dur = mark_beat("06_live_tools")
        pg.locator("button.tab-btn", has_text="Load Custom FEN").click()
        pg.wait_for_selector("#load", timeout=10000)
        pg.evaluate("document.querySelector('.tool-panel')?.scrollIntoView({behavior:'smooth', block:'center'})")
        pg.wait_for_timeout(700)
        # Paste classic Ruy Lopez FEN and click Load Board
        pg.locator("#load").fill("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3")
        pg.wait_for_timeout(700)
        pg.locator("button", has_text="Load Board").click()
        pg.wait_for_selector("[data-sq='f1']", timeout=15000)
        pg.wait_for_timeout(800)
        # Play Bb5 on the custom board -> triggers live Stockfish 18 grading and opens BYOK panel automatically!
        pg.locator("[data-sq='f1']").click()
        pg.wait_for_timeout(500)
        pg.locator("[data-sq='b5']").click()
        pg.wait_for_selector(".tool-panel", timeout=30000)
        pg.wait_for_timeout(800)
        pg.evaluate("document.querySelector('.tool-panel')?.scrollIntoView({behavior:'smooth', block:'center'})")
        ring(pg, ".tool-panel")
        hold_until(s, dur + 0.65)
        ring(pg, None)

        # ---- BEAT 07: Failure Map -> filter Sacrifices -> click a blunder dot ----
        pg.locator(".nav-links a[data-view='map']").click()
        pg.wait_for_selector("#view-map svg", timeout=15000)
        pg.wait_for_timeout(500)
        s, dur = mark_beat("07_failure_map")
        pg.wait_for_timeout(2800)
        # Filter stratum to sacrifice
        pg.evaluate("""() => {
            const s = [...document.querySelectorAll('#view-map select')].find(x => [...x.options].some(o => o.value === 'sacrifice'));
            if (s) { s.value = 'sacrifice'; s.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        pg.wait_for_timeout(2800)
        # Highlight upper-right praised blunders
        ring(pg, "#view-map svg")
        hold_until(s, dur + 0.60)
        ring(pg, None)

        # ---- BEAT 08: Leaderboard -> 4D metrics + curves + open diagnostic fold ----
        pg.locator(".nav-links a[data-view='leaderboard']").click()
        pg.wait_for_selector("#view-leaderboard table", timeout=15000)
        pg.wait_for_timeout(500)
        s, dur = mark_beat("08_leaderboard")
        pg.wait_for_timeout(3200)
        pg.evaluate("window.scrollBy({top: 430, behavior: 'smooth'})")
        pg.wait_for_timeout(3400)
        pg.evaluate("""() => {
            const det = document.querySelectorAll('#view-leaderboard details')[1];
            if (det) { det.open = true; det.scrollIntoView({behavior:'smooth', block:'center'}); }
        }""")
        hold_until(s, dur + 0.60)

        # ---- BEAT 09: Evaluate & API -> 30-pos sample trace overlay + REST/CLI/MCP ----
        pg.locator(".nav-links a[data-view='evaluate']").click()
        pg.wait_for_selector("#view-evaluate button", timeout=15000)
        pg.wait_for_timeout(500)
        s, dur = mark_beat("09_evaluate_api")
        pg.locator("button", has_text="Try 30-Position Sample Trace").click()
        pg.wait_for_selector("#custom-banner:not([hidden])", timeout=15000)
        pg.wait_for_timeout(1200)
        ring(pg, "#custom-banner")
        pg.wait_for_timeout(3400)
        ring(pg, None)
        pg.evaluate("window.scrollBy({top: 520, behavior: 'smooth'})")
        pg.wait_for_timeout(1400)
        ring(pg, ".api-grid")
        hold_until(s, dur + 0.65)
        ring(pg, None)

        # ---- BEAT 10: Clean Emerald Outro Card ----
        set_pill(pg, "")
        show_card(
            pg,
            "Open Source · GPL-3.0 & CC BY 4.0",
            "VeriChess",
            "Live System · REST API · Python SDK & CLI · MCP Server",
            "stevenkaseiyo-verichess.hf.space  ·  github.com/WuizaKaseiyo/verichess",
        )
        s, dur = mark_beat("10_outro")
        set_pill(pg, "")
        hold_until(s, dur + 1.4)

        video_path = pg.video.path()
        pg.close()
        ctx.close()
        browser.close()

    with open(VID / "timeline.json", "w") as f:
        json.dump(timeline, f, indent=2)
    print(f"Recorded raw video: {video_path} ({len(timeline)} beats)")
    return pathlib.Path(video_path), timeline


def fmt_ts(sec: float, vtt=False) -> str:
    ms = int(round(sec * 1000))
    h = ms // 3600000
    m = (ms % 3600000) // 60000
    s = (ms % 60000) // 1000
    rem = ms % 1000
    sep = "." if vtt else ","
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{rem:03d}"


def write_subtitles(timeline):
    srt_lines = []
    vtt_lines = ["WEBVTT", ""]
    idx = 1
    for item in timeline:
        # Split long sentences cleanly into ~2 subtitle chunks for comfortable reading
        words = item["text"].split()
        max_words = 14
        chunks = [" ".join(words[i:i + max_words]) for i in range(0, len(words), max_words)]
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
    print("Wrote SRT and VTT subtitles.")


def mux_video(raw_webm: pathlib.Path, timeline):
    out_mp4 = VID / "VeriChess-demo.mp4"
    inputs = ["-i", str(raw_webm)]
    filter_parts = []
    mix_labels = []
    for idx, item in enumerate(timeline, start=1):
        mp3 = AUDIO / f"{item['id']}.mp3"
        inputs.extend(["-i", str(mp3)])
        delay_ms = max(0, int(round(item["start"] * 1000)))
        filter_parts.append(f"[{idx}:a]adelay={delay_ms}|{delay_ms},volume=1.15[a{idx}]")
        mix_labels.append(f"[a{idx}]")

    filter_complex = ";".join(filter_parts) + f";{''.join(mix_labels)}amix=inputs={len(timeline)}:normalize=0:dropout_transition=0[aout]"
    cmd = [
        FFMPEG, "-y",
        *inputs,
        "-filter_complex", filter_complex,
        "-map", "0:v:0",
        "-map", "[aout]",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "22",
        "-pix_fmt", "yuv420p",
        "-r", "30",
        "-c:a", "aac",
        "-b:a", "160k",
        "-movflags", "+faststart",
        "-shortest",
        str(out_mp4),
    ]
    print("Muxing 1080p MP4 with synchronized narration...")
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    shutil.copy2(out_mp4, DOCS_ASSETS / "verichess-demo.mp4")
    dur = ffprobe_duration(out_mp4)
    size_mb = out_mp4.stat().st_size / (1024 * 1024)
    print(f"DONE: {out_mp4} ({dur:.1f}s, {size_mb:.2f} MB)")


def main():
    asyncio.run(generate_audio())
    raw_webm, timeline = record_video()
    write_subtitles(timeline)
    mux_video(raw_webm, timeline)


if __name__ == "__main__":
    main()

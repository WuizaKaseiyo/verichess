#!/usr/bin/env python3
"""
Build the concise ~90-second 1080p VeriChess usage walkthrough demo video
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
RATE = "+8%"
BASE_URL = "https://stevenkaseiyo-verichess.hf.space"

BEATS = [
    {
        "id": "01_overview_v3",
        "chapter": "1 · Overview",
        "text": (
            "VeriChess verifies LLM judges against Stockfish 18 and chess rules. "
            "On Overview, an interactive board sits beside a two-bar truth check, "
            "exposing Gemini's blunder and illegal move Kh6, versus Opus's verified pass on the same board."
        ),
    },
    {
        "id": "02_inline_check_v3",
        "chapter": "2 · Live Rationale Check",
        "text": (
            "Click Edit to verify any rationale in place. "
            "Adding an impossible move like Queen to a1 immediately underlines it in red."
        ),
    },
    {
        "id": "03_compare_perturb_v3",
        "chapter": "3 · Judges & Prompts",
        "text": (
            "Switch prompting conditions like Colours swapped or Engine continuation right on the board, "
            "or expand the drawer below to compare all five judges across every candidate move."
        ),
    },
    {
        "id": "04_live_tools_v3",
        "chapter": "4 · Live Stockfish & BYOK",
        "text": (
            "Paste any custom FEN to grade a move live with Stockfish 18, here playing Bishop to b5, "
            "then test any external LLM on the spot with your own browser-only API key."
        ),
    },
    {
        "id": "05_leaderboard_map_v3",
        "chapter": "5 · Leaderboard & Failure Map",
        "text": (
            "Leaderboard opens with a plain-English metric guide above all four verification dimensions and calibration curves, "
            "with the seven-thousand-move Failure Map folded neatly below to isolate praised blunders."
        ),
    },
    {
        "id": "06_evaluate_api_v3",
        "chapter": "6 · Evaluate & API",
        "text": (
            "In Evaluate and API, upload a JSONL trace or load our thirty-position sample to overlay a new judge across every view, "
            "or integrate via REST, CLI, Python SDK, and MCP."
        ),
    },
    {
        "id": "07_outro_v3",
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
    print(f"Checking/generating crisp British neural voiceover ({VOICE}, {RATE})...")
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
      position:absolute; inset:0; background:linear-gradient(135deg,#10372b 0%,#174c3c 60%,#1c5b48 100%);
      color:#f7f6f2; display:flex; flex-direction:column; align-items:center; justify-content:center;
      gap:14px; opacity:0; transition:opacity .4s ease; text-align:center; padding:48px;
    }
    #vc-title.on { opacity:1; }
    #vc-title .kicker {
      font-family:'JetBrains Mono',monospace; font-size:15px; letter-spacing:.12em; text-transform:uppercase;
      color:#b8e1d2; background:rgba(255,255,255,.1); padding:5px 15px; border-radius:999px;
    }
    #vc-title h1 {
      font-family:'Newsreader',Georgia,serif; font-size:76px; font-weight:700; margin:0; letter-spacing:-.02em;
    }
    #vc-title p { font-size:26px; margin:0; color:#e4efe9; max-width:940px; line-height:1.38; }
    #vc-title .url {
      margin-top:10px; font-family:'JetBrains Mono',monospace; font-size:20px; color:#fff;
      background:rgba(0,0,0,.22); border:1px solid rgba(255,255,255,.22); padding:9px 20px; border-radius:10px;
    }
    #vc-pill {
      position:absolute; right:20px; top:14px;
      background:rgba(23,76,60,.92); color:#fff; border:1px solid rgba(255,255,255,.18);
      padding:5px 13px; border-radius:999px; font-size:13px; font-weight:600;
      box-shadow:0 4px 14px rgba(0,0,0,.15); opacity:0; transition:opacity .25s ease;
    }
    #vc-pill.on { opacity:1; }
    .vc-ring {
      outline:3px solid #174c3c !important; outline-offset:3px; border-radius:8px;
      box-shadow:0 0 0 7px rgba(23,76,60,.16) !important; transition:all .2s ease;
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

        pg.goto(BASE_URL, wait_until="networkidle", timeout=60000)
        pg.wait_for_selector(".io-snippet-wrap .unplayable", timeout=30000)
        inject(pg)
        show_card(
            pg,
            "System Demonstration",
            "VeriChess",
            "Chess as a Verifiable Testbed for LLM-as-a-Judge",
            "stevenkaseiyo-verichess.hf.space",
        )
        pg.wait_for_timeout(350)

        # ---- BEAT 01: Quick 1.9s title -> Overview Big Board & 2-Bar Check -> Opus Pass ----
        s, dur = mark_beat("01_overview_v3")
        set_pill(pg, "")
        pg.wait_for_timeout(1900)
        hide_card(pg)
        pg.wait_for_timeout(350)
        set_pill(pg, beat_map["01_overview_v3"]["chapter"])
        ring(pg, ".io-col-in")
        pg.wait_for_timeout(2400)
        ring(pg, ".meter-list")
        pg.wait_for_timeout(4200)
        ring(pg, None)
        pg.locator(".try-chip", has_text="Correct pass").click()
        pg.wait_for_timeout(1000)
        ring(pg, ".io-card")
        hold_until(s, dur + 0.4)
        ring(pg, None)

        # ---- BEAT 02: Switch back to Blunder, Edit rationale + add Qa1+ ----
        pg.locator(".try-chip", has_text="Overconfident blunder").click()
        pg.wait_for_timeout(450)
        s, dur = mark_beat("02_inline_check_v3")
        pg.locator(".io-snippet-actions button", has_text="Edit").click()
        pg.wait_for_timeout(650)
        ta = pg.locator(".io-edit-area")
        ta.fill(ta.input_value().rstrip() + " White could also try Qa1+.")
        pg.wait_for_timeout(1100)
        pg.locator(".io-card button.primary", has_text="Check").click()
        pg.wait_for_selector(".io-snippet-wrap .unplayable", timeout=15000)
        pg.wait_for_timeout(600)
        ring(pg, ".io-snippet-wrap")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 03: Prompt perturbation + Expand Compare all 5 judges drawer ----
        s, dur = mark_beat("03_compare_perturb_v3")
        pg.evaluate("""() => {
            const s = document.querySelector('.ov-prompt-inline select');
            if (s) { s.classList.add('vc-ring'); s.value = 'mirror'; s.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        pg.wait_for_timeout(2400)
        pg.evaluate("""() => {
            const s = document.querySelector('.ov-prompt-inline select');
            if (s) { s.value = 'pv'; s.dispatchEvent(new Event('change', {bubbles:true})); }
        }""")
        pg.wait_for_timeout(1600)
        pg.locator("summary", has_text="Compare all").click()
        pg.wait_for_selector("table.moves", timeout=10000)
        pg.evaluate("document.querySelector('table.moves')?.scrollIntoView({behavior:'smooth', block:'center'})")
        pg.wait_for_timeout(500)
        ring(pg, "table.moves")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 04: Custom FEN via drawer -> play Bb5 live Stockfish 18 -> BYOK ----
        s, dur = mark_beat("04_live_tools_v3")
        pg.locator("summary", has_text="Test your own model").click()
        pg.wait_for_timeout(250)
        pg.locator(".ov-folds button.tab-btn", has_text="Custom FEN / PGN").click()
        pg.wait_for_selector("#load", timeout=10000)
        pg.locator("#load").fill("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3")
        pg.wait_for_timeout(450)
        pg.locator(".ov-folds button.primary", has_text="Load board").click()
        pg.wait_for_selector("h2:has-text('Drag a piece to score a move')", timeout=15000)
        pg.wait_for_timeout(500)
        pg.locator("[data-sq='f1']").click()
        pg.wait_for_selector(".sq.target", timeout=15000)
        pg.wait_for_timeout(300)
        pg.locator("[data-sq='b5']").click()
        pg.wait_for_selector(".ov-head-row:has-text('Custom live position')", timeout=30000)
        pg.wait_for_timeout(600)
        pg.evaluate("document.querySelector('.ov-folds .tool-panel')?.scrollIntoView({behavior:'smooth', block:'center'})")
        ring(pg, ".ov-folds .tool-panel")
        hold_until(s, dur + 0.5)
        ring(pg, None)

        # ---- BEAT 05: Leaderboard (Metric Guide + Table + Charts + Folded Failure Map) ----
        pg.locator(".nav-links a[data-view='leaderboard']").click()
        pg.wait_for_selector(".metric-guide", timeout=15000)
        pg.wait_for_timeout(350)
        s, dur = mark_beat("05_leaderboard_map_v3")
        ring(pg, ".metric-guide")
        pg.wait_for_timeout(3000)
        ring(pg, None)
        pg.evaluate("window.scrollBy({top: 460, behavior: 'smooth'})")
        pg.wait_for_timeout(2000)
        pg.locator("#failure-map-fold summary").click()
        pg.wait_for_selector("#failure-map-fold svg", timeout=15000)
        pg.evaluate("document.querySelector('#failure-map-fold')?.scrollIntoView({behavior:'smooth', block:'start'})")
        pg.wait_for_timeout(500)
        ring(pg, "#failure-map-fold")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 06: Evaluate & API (30-pos Sample Trace + tabbed code box) ----
        pg.locator(".nav-links a[data-view='evaluate']").click()
        pg.wait_for_selector("#view-evaluate button", timeout=15000)
        pg.wait_for_timeout(350)
        s, dur = mark_beat("06_evaluate_api_v3")
        pg.locator("button", has_text="Load sample").click()
        pg.wait_for_selector("#custom-banner:not([hidden])", timeout=15000)
        pg.wait_for_timeout(900)
        ring(pg, "#custom-banner")
        pg.wait_for_timeout(2800)
        ring(pg, None)
        pg.evaluate("window.scrollBy({top: 520, behavior: 'smooth'})")
        pg.wait_for_timeout(1000)
        ring(pg, ".code-tabs")
        hold_until(s, dur + 0.45)
        ring(pg, None)

        # ---- BEAT 07: Clean Emerald Outro ----
        set_pill(pg, "")
        show_card(
            pg,
            "Open Source · GPL-3.0 & CC BY 4.0",
            "VeriChess",
            "Live System · REST API · Python SDK & CLI · MCP Server",
            "stevenkaseiyo-verichess.hf.space  ·  github.com/WuizaKaseiyo/verichess",
        )
        s, dur = mark_beat("07_outro_v3")
        hold_until(s, dur + 1.1)

        video_path = pg.video.path()
        pg.close()
        ctx.close()
        browser.close()

    return pathlib.Path(video_path), timeline


def fmt_ts(sec: float, vtt=False) -> str:
    ms = int(round(sec * 1000))
    h, m, s, rem = ms // 3600000, (ms % 3600000) // 60000, (ms % 60000) // 1000, ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d}{'.' if vtt else ','}{rem:03d}"


def build_outputs(raw_webm: pathlib.Path, timeline):
    trim = max(0.0, timeline[0]["start"] - 0.12)
    shifted = [{**it, "start": round(max(0.0, it["start"] - trim), 3)} for it in timeline]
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
    inputs = ["-ss", f"{trim:.3f}", "-i", str(raw_webm)]
    filter_parts, mix_labels = [], []
    for i, item in enumerate(shifted, start=1):
        mp3 = AUDIO / f"{item['id']}.mp3"
        inputs.extend(["-i", str(mp3)])
        delay_ms = max(0, int(round(item["start"] * 1000)))
        filter_parts.append(f"[{i}:a]adelay={delay_ms}|{delay_ms},volume=1.15[a{i}]")
        mix_labels.append(f"[a{i}]")

    fc = (
        "[0:v]scale=1920:1080:flags=lanczos[vout];"
        + ";".join(filter_parts)
        + f";{''.join(mix_labels)}amix=inputs={len(shifted)}:normalize=0:dropout_transition=0[aout]"
    )
    subprocess.run(
        [
            FFMPEG, "-y", *inputs,
            "-filter_complex", fc,
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "22",
            "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart", "-shortest",
            str(out_mp4),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )
    shutil.copy2(out_mp4, DOCS_ASSETS / "verichess-demo.mp4")
    # Extract crisp Overview poster at t=4.5s
    subprocess.run(
        [FFMPEG, "-y", "-ss", "4.5", "-i", str(out_mp4), "-frames:v", "1", "-q:v", "2", str(DOCS_ASSETS / "video-poster.jpg")],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    dur = ffprobe_duration(out_mp4)
    size_mb = out_mp4.stat().st_size / (1024 * 1024)
    print(f"DONE: {out_mp4} ({dur:.1f}s, {size_mb:.2f} MB)")


def main():
    asyncio.run(generate_audio())
    raw_webm, timeline = record_video()
    build_outputs(raw_webm, timeline)


if __name__ == "__main__":
    main()

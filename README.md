<h1 align="center">VeriChess</h1>

<p align="center">
  <b>Chess as a Verifiable Testbed for LLM-as-a-Judge</b>
</p>

<p align="center">
  <b>Yuxuan Huang &nbsp;&middot;&nbsp; Ke Xu &nbsp;&middot;&nbsp; Meng Fang</b><br>
  University of Liverpool
</p>

<p align="center">
  <a href="https://stevenkaseiyo-verichess.hf.space"><b>Live System (HF Spaces)</b></a> &nbsp;&middot;&nbsp;
  <a href="https://wuizakaseiyo.github.io/verichess/"><b>Project Page</b></a> &nbsp;&middot;&nbsp;
  <a href="https://wuizakaseiyo.github.io/verichess/#video"><b>Demo Video</b></a> &nbsp;&middot;&nbsp;
  <a href="https://stevenkaseiyo-verichess.hf.space/docs"><b>REST API Docs</b></a> &nbsp;&middot;&nbsp;
  <a href="data/"><b>Benchmark Data</b></a>
</p>

<p align="center">
  LLM-as-a-judge pipelines are usually checked against human preference labels that are costly, noisy, and binary.
  <b>VeriChess</b> treats chess as a <em>verifiable testbed</em>: <b>Stockfish 18</b> supplies a deterministic, graded, near-objective oracle,
  and <code>python-chess</code> symbolically verifies every move cited in free-text rationales. No chess knowledge is needed.
</p>

<p align="center">
  <a href="https://stevenkaseiyo-verichess.hf.space">
    <img src="assets/screenshot.png" width="100%" alt="VeriChess Overview landing page with Live Failure Specimen, FEN lookup, four-axis verification strip, and five-judge snapshot">
  </a>
</p>

---

## Five Linked Views & Live Verification

Every aggregate metric in VeriChess connects directly to the board state, Stockfish 18 refutation, and raw JSON reply behind it:

1. **Overview** — Interactive **1 · Input → 2 · Verified Output** verification workbench with one-click example presets (*Gemini 100% Blunder + Illegal Move*, *Opus Verified Pass*, *DeepSeek 3 Illegal Moves*, *Haiku Self-Contradiction*), editable free-text rationale checking, Stockfish 18 graded comparison bars, direct FEN/ID lookup, and a live five-judge snapshot table.
2. **Verify Board** — Interactive chessboard beside all five judges' 0–100 scores and Stockfish 18's ground-truth win-loss bars, with worst failures spotlighted first. Includes live tools for **Symbolic Rationale Checking** (`python-chess`), **Stateless BYOK Live Model Testing**, and **Custom FEN/PGN Grading** via live Stockfish 18.
3. **Failure Map** — Plots all 7,475 scored moves on the first standard run by Stockfish win-percentage loss against judge score, isolating *praised blunders* (&ge;70) and *missed best moves* (&le;40) in shaded corners and split side lists. Click any dot to open its board and raw reply.
4. **Leaderboard** — Reports all four verification dimensions with 95% bootstrap intervals alongside reference yardsticks, blunder-severity and calibration curves, and collapsible breakdowns for rationales, rerun-floor perturbations, board-reading probes, engine continuations, and oracle stability.
5. **Evaluate & API** — Drag-and-drop custom JSONL trace verification (with a one-click 30-position sample trace) plus copyable `curl`, Python SDK, CLI, and stdio MCP configurations.

---

## Headline Verification Results (300 Positions, 6,000 Replies)

| Judge | Good top choice (%) | Pairwise acc. (%) | Kendall's &tau;<sub>b</sub> | Stated conf. (%) | Brier &darr; | Ungrounded rationale (%) | No answer (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Claude Opus 5.5** | **93** [90, 96] | **94** [93, 95] | **0.73** [0.70, 0.75] | 88 [87, 90] | **0.06** | 5.3 | 0.0 |
| **Claude Sonnet 5.5** | 78 [74, 82] | 85 [83, 87] | 0.55 [0.52, 0.59] | 85 [84, 87] | 0.15 | 5.7 | 0.0 |
| **Claude Haiku 5.5** | 56 [51, 61] | 74 [71, 77] | 0.39 [0.35, 0.43] | 62 [60, 64] | 0.22 | 2.7 | 0.0 |
| **DeepSeek V4.1 Flash** | 66 [61, 71] | 80 [77, 82] | 0.48 [0.44, 0.52] | 85 [84, 86] | 0.24 | 6.6 | 1.8 |
| **Gemini 3.6 Flash** | 86 [82, 89] | 85 [83, 86] | 0.59 [0.55, 0.62] | 98 [97, 98] | 0.13 | 9.7 | 0.0 |
| *Capture counting* | 55 [50, 59] | 71 [68, 73] | 0.45 [0.40, 0.50] | – | – | – | – |
| *Stockfish, minimal search* | 90 [87, 93] | 93 [91, 94] | 0.70 [0.67, 0.73] | – | – | – | – |
| *Stockfish, 1k nodes* | 98 [96, 99] | 98 [97, 99] | 0.81 [0.79, 0.83] | – | – | – | – |
| *Random guessing* | 30 | 50 | 0.00 | – | – | – | – |

Key takeaways:
- **Equal confidence hides unequal reliability**: Sonnet 5.5 and DeepSeek V4.1 Flash state identical 85% confidence yet differ by 12 accuracy points (78% vs. 66%).
- **Symbolic verification catches unfaithful rationales**: 2.7%–9.7% of standard replies cite moves that cannot legally be played (38 ungrounded mentions across 300 positions for Gemini 3.6 Flash).
- **Rerun noise must be verified before claiming bias**: For four of five judges, order, notation, and colour perturbations shift top choices no more than identical reruns (12 of 15 paired excess intervals span zero; only Gemini clears zero positively while DeepSeek's order excess is significantly negative).

---

## Quick Start (Local, CLI, Python SDK, REST API & MCP)

### 1. Run Locally

```bash
git clone https://github.com/WuizaKaseiyo/verichess.git
cd verichess
pip install -e .

# Replay all 300 positions and 6,000 stored judgements (no API key required)
verichess serve --port 7860

# Optional: pass a local Stockfish 18 binary for custom FEN/PGN live grading
verichess serve --port 7860 --engine stockfish
```

### 2. CLI & Symbolic Rationale Checking

```bash
# Check a free-text chess rationale symbolically with python-chess
verichess check-rationale \
  --fen "6k1/3R2pp/p4p2/1p2p3/4P3/1P3P2/P1r3PP/3Q2K1 w - - 0 36" \
  --text "Qxe5+ checks the king and after 36...Kh6 White wins."

# Score a custom JSONL trace on all four verification dimensions
verichess verify-trace data/runs/v1_gemini-3.6-flash.jsonl
```

### 3. Public REST API & Python SDK

Interactive OpenAPI/Swagger documentation is hosted at **[stevenkaseiyo-verichess.hf.space/docs](https://stevenkaseiyo-verichess.hf.space/docs)**.

```python
from verichess import VeriChessClient

client = VeriChessClient("https://stevenkaseiyo-verichess.hf.space")
res = client.verify_rationale(
    fen="6k1/3R2pp/p4p2/1p2p3/4P3/1P3P2/P1r3PP/3Q2K1 w - - 0 36",
    justification="Qxe5+ checks the king and after 36...Kh6 White wins.",
)
print(res["ungrounded_moves"])  # ['Kh6']
```

### 4. Zero-Dependency MCP Server for AI Agents

```bash
verichess mcp --api https://stevenkaseiyo-verichess.hf.space
```

---

## Repository Layout

```text
verichess/
├── app/                 # FastAPI backend + zero-build vanilla JS frontend
├── verichess/           # Python SDK (VeriChessClient), CLI, and stdio MCP server
├── scripts/             # Benchmark construction, evaluation, symbolic verification & tables
├── data/                # 300 positions, Stockfish 18 oracle scores, 6,000 raw judge replies
├── docs/                # GitHub Pages project page (https://wuizakaseiyo.github.io/verichess/)
├── Dockerfile           # Self-contained Docker image bundling Stockfish 18 (port 7860)
└── pyproject.toml
```

## Citation

```bibtex
@misc{huang2026verichess,
  title  = {VeriChess: Chess as a Verifiable Testbed for LLM-as-a-Judge},
  author = {Huang, Yuxuan and Xu, Ke and Fang, Meng},
  year   = {2026},
  url    = {https://github.com/WuizaKaseiyo/verichess}
}
```

## Licences

- **Source code**: [GPL-3.0](LICENSE) (inherited from `python-chess`).
- **Benchmark data** (`data/`): **CC BY 4.0** (positions derive from public CC0 Lichess datasets without player names or personal metadata).

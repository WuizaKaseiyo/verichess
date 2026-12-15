"""VeriChess server: interactive verification testbed and public REST API for LLM-as-a-Judge via Chess.

Run locally:
  python app/server.py
  python app/server.py --engine stockfish --port 7860

Environment variables (for Docker / Hugging Face Spaces):
  PORT                       listening port (default 7860)
  VERICHESS_HOST             bind host (default 0.0.0.0)
  VERICHESS_ENGINE           UCI engine command (auto-detects `stockfish` in PATH if unset)
  VERICHESS_LIVE_NODES       Stockfish node budget for live queries (default 500000)
  VERICHESS_ALLOW_LOCAL_BYOK set to 1 to allow localhost BYOK endpoints in local dev
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import logging
import os
import pathlib
import shlex
import shutil
import sys
import threading
import time
import uuid
from collections import OrderedDict
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import chess
import chess.engine
import chess.pgn
import chess.svg
import uvicorn
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from judge_prompt import CONDITIONS
from judges import JUDGES, ask
from justify import spans
from metrics import baselines, judge_report, load_check, load_runs, reference_check
from oracle import CP_CAP, Oracle, band, sort_key, win_percent
from verify_trace import ask_byok, verify_rationale_detail, verify_uploaded_trace


def _default_runs() -> list[str]:
    found = sorted(glob.glob(str(ROOT / "data" / "runs" / "v1_*.jsonl")))
    return found or [str(ROOT / "data" / "runs" / "smoke.jsonl")]


def _default_checks() -> list[str]:
    cands = [ROOT / "data" / "engine_check_v1.jsonl", ROOT / "data" / "engine_check_v1_low.jsonl"]
    return [str(p) for p in cands if p.exists()]


def _default_engine() -> str:
    env = os.environ.get("VERICHESS_ENGINE", "").strip()
    if env:
        return env
    return shutil.which("stockfish") or ""


def parse_args(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(description="VeriChess verification server and REST API")
    ap.add_argument("--positions", default=str(ROOT / "data" / "positions_v1_300.jsonl"))
    ap.add_argument("--runs", nargs="+", default=None)
    ap.add_argument("--engine-check", nargs="*", default=None)
    ap.add_argument("--marks", default=str(ROOT / "data" / "justify_marks.json"))
    ap.add_argument("--justify", default=str(ROOT / "data" / "justify_v1.json"))
    ap.add_argument("--note", default=os.environ.get("VERICHESS_NOTE", ""))
    ap.add_argument("--engine", default=_default_engine())
    ap.add_argument("--live-judges", action="store_true")
    ap.add_argument("--live-nodes", type=int, default=int(os.environ.get("VERICHESS_LIVE_NODES", "500000")))
    ap.add_argument("--host", default=os.environ.get("VERICHESS_HOST", "0.0.0.0"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "7860")))
    ap.add_argument("--export", help="write precomputed payload JSON and exit")
    args = ap.parse_args(argv)
    if args.runs is None:
        args.runs = _default_runs()
    if args.engine_check is None:
        args.engine_check = _default_checks()
    return args


A = parse_args([] if "uvicorn" in sys.argv[0] else None)
LIVE_NODES = A.live_nodes
ALLOW_LOCAL_BYOK = os.environ.get("VERICHESS_ALLOW_LOCAL_BYOK", "0") == "1"

POSITIONS = [json.loads(line) for line in open(A.positions)]
BY_ID = {p["id"]: p for p in POSITIONS}
MARKS = json.loads(pathlib.Path(A.marks).read_text()) if pathlib.Path(A.marks).exists() else {}
JUSTIFY_SUMMARY = json.loads(pathlib.Path(A.justify).read_text()) if pathlib.Path(A.justify).exists() else {}

LIVE: OrderedDict[str, dict[str, Any]] = OrderedDict()
MAX_LIVE_CACHE = 200
_STABLE_IDS: set[str] | None = None
_PAYLOAD_CACHE: dict[str, Any] | None = None


def build_payload() -> dict[str, Any]:
    global _STABLE_IDS
    runs, failed = load_runs(A.runs)
    runs = {k: r for k, r in runs.items() if k[1] in BY_ID}
    used = [j for j in JUDGES if any(k[0] == j for k in runs)]
    meta_path = pathlib.Path(str(A.positions).replace(".jsonl", ".meta.json"))
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    check = {i: r for i, r in load_check(A.engine_check).items() if i in BY_ID} if A.engine_check else {}
    reference, stable = reference_check(POSITIONS, check) if check else (None, None)
    _STABLE_IDS = stable
    return {
        "system": "VeriChess",
        "version": "1.0.0",
        "baselines": baselines(POSITIONS, check) if check else [],
        "reference": reference,
        "note": A.note,
        "engine": {"name": meta.get("engine") or "Stockfish 18", "nodes": meta.get("ref_nodes") or 4_000_000},
        "conditions": CONDITIONS,
        "colors": {j: v.get("color", "#566674") for j, v in JUDGES.items()},
        "judges": {j: JUDGES[j]["label"] for j in used},
        "positions": POSITIONS,
        "runs": [
            {
                **{k: r[k] for k in ("judge", "id", "condition", "run", "scores", "ranking", "justification", "confidence")},
                "unplayable": MARKS.get(f"{r['judge']}|{r['id']}|{r['condition']}|{r.get('run', 0)}", []),
            }
            for r in runs.values()
            if r["condition"] != "probe"
        ],
        "no_answer": {j: sum(k[0] == j and k[1] in BY_ID for k in failed) for j in used},
        "asked": {j: sum(k[0] == j for k in runs) + sum(k[0] == j and k[1] in BY_ID for k in failed) for j in used},
        "reports": {j: judge_report(j, POSITIONS, runs, stable, failed) for j in used},
        "justify": {j: JUSTIFY_SUMMARY[j] for j in used if j in JUSTIFY_SUMMARY},
    }


def get_payload() -> dict[str, Any]:
    global _PAYLOAD_CACHE
    if _PAYLOAD_CACHE is None:
        _PAYLOAD_CACHE = build_payload()
    return _PAYLOAD_CACHE


app = FastAPI(
    title="VeriChess API",
    description=(
        "Chess as a verifiable testbed for LLM-as-a-Judge. "
        "Verify LLM judge scores, rankings, verbalised confidence, and free-text chess rationales "
        "against a graded, deterministic Stockfish 18 oracle and python-chess symbolic rules."
    ),
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.getLogger("chess.engine").setLevel(logging.ERROR)
_lock = threading.Lock()
_oracle: Oracle | None = None
_engine_name: str | None = None


def with_engine(fn):
    """Run fn(oracle) with a shared single-threaded Stockfish instance, restarting once on error."""
    global _oracle, _engine_name
    if not A.engine:
        raise HTTPException(503, "Live Stockfish engine is not configured on this server.")
    with _lock:
        for attempt in (0, 1):
            try:
                if _oracle is None:
                    _oracle = Oracle(shlex.split(A.engine))
                    _engine_name = _oracle.name
                return fn(_oracle)
            except (chess.engine.EngineError, TimeoutError, OSError) as e:
                _oracle = None
                if attempt:
                    raise HTTPException(503, f"Live engine unavailable ({type(e).__name__}): {e}")


def board_from(fen: str) -> chess.Board:
    try:
        b = chess.Board(fen.strip())
    except ValueError as e:
        raise HTTPException(400, f"Invalid FEN: {e}")
    if not b.is_valid():
        raise HTTPException(400, "Impossible chess position (check kings, pawns, and side to move).")
    return b


def _cache_live(pid: str, pos: dict[str, Any]) -> None:
    LIVE[pid] = pos
    LIVE.move_to_end(pid)
    while len(LIVE) > MAX_LIVE_CACHE:
        LIVE.popitem(last=False)


# ---------- Pydantic schemas for OpenAPI /docs ----------

class PositionRequest(BaseModel):
    fen: str = Field(..., examples=["r3r1k1/pp3pbp/2p3p1/3pP3/3P2b1/2N2N2/PPQ2PPP/R3R1K1 w - - 0 1"])


class PgnRequest(BaseModel):
    pgn: str


class AnalyseRequest(BaseModel):
    fen: str
    uci: str = Field(..., description="Legal move in UCI notation, e.g. e2e4")


class RationaleRequest(BaseModel):
    fen: str
    justification: str = Field(..., description="Free-text judge rationale citing chess moves or variations")


class ByokVerifyRequest(BaseModel):
    position_id: str | None = Field(None, description="ID of a benchmark or live-analysed position")
    fen: str | None = Field(None, description="Optional custom FEN (requires uci and live Stockfish)")
    uci: str | None = Field(None, description="Optional played move in UCI if passing custom FEN")
    provider: str = Field("openai", description="'openai' (OpenRouter / OpenAI / OpenAI-compatible) or 'anthropic'")
    base_url: str = Field("https://openrouter.ai/api/v1", description="Base URL for OpenAI-compatible APIs")
    model: str = Field(..., examples=["openai/gpt-4o-mini", "deepseek/deepseek-chat"])
    api_key: str = Field(..., description="Your API key (used in-memory only; never stored or logged)")
    condition: str = Field("base", description="Prompting condition: base | reverse | uci | mirror | pv")
    effort: str | None = Field("default", description="Optional reasoning effort: default | low | medium | high")
    custom_prompt: str | None = Field(None, description="Optional custom user prompt override")


class TraceUploadRequest(BaseModel):
    label: str = Field(..., examples=["My Custom Judge (GPT-5)"])
    color: str = Field("#0d9488", description="Hex colour for charts")
    jsonl: str = Field(..., description="JSONL trace records matching VeriChess position IDs")


@app.middleware("http")
async def revalidate(request, call_next):
    response = await call_next(request)
    if not request.url.path.startswith("/pieces/"):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


# ---------- Core data & discovery endpoints ----------

@app.get("/api/status", tags=["System"])
def api_status():
    p = get_payload()
    return {
        "system": "VeriChess",
        "version": "1.0.0",
        "engine": bool(A.engine),
        "engine_name": _engine_name or p["engine"]["name"],
        "live_nodes": LIVE_NODES,
        "byok_enabled": True,
        "trace_upload_enabled": True,
        "live_judges": {j: v["label"] for j, v in JUDGES.items()} if A.live_judges else {},
        "counts": {
            "positions": len(POSITIONS),
            "judges": len(p["judges"]),
            "judgements": sum(p["asked"].values()),
        },
    }


@app.get("/api/data", tags=["System"])
def api_data():
    return get_payload()


@app.get("/api/report", tags=["Verification"])
def api_report():
    """Return the complete 4-dimensional verification report for all benchmarked judges."""
    p = get_payload()
    return {
        "system": p["system"],
        "engine": p["engine"],
        "judges": p["judges"],
        "reports": p["reports"],
        "justify": p["justify"],
        "baselines": p["baselines"],
        "reference": p["reference"],
        "no_answer": p["no_answer"],
        "asked": p["asked"],
    }


@app.get("/api/positions", tags=["Positions"])
def api_positions(
    stratum: str | None = Query(None, description="Filter by category: mate|sacrifice|quiet_move|tactic|positional|endgame"),
    turn: str | None = Query(None, description="Filter by side to move: white|black"),
    limit: int = Query(50, ge=1, le=300),
    offset: int = Query(0, ge=0),
):
    """List positions from the 300-position Stockfish-verified chess benchmark."""
    items = POSITIONS
    if stratum:
        items = [p for p in items if p["stratum"] == stratum]
    if turn:
        items = [p for p in items if p["turn"] == turn]
    return {
        "total": len(items),
        "offset": offset,
        "limit": limit,
        "positions": items[offset : offset + limit],
    }


@app.get("/api/positions/{pos_id}", tags=["Positions"])
def api_position_detail(pos_id: str, condition: str = Query("base")):
    """Get a single position with its Stockfish oracle scores and stored judge verdicts."""
    pos = BY_ID.get(pos_id) or LIVE.get(pos_id)
    if not pos:
        raise HTTPException(404, f"Position '{pos_id}' not found.")
    p = get_payload()
    verdicts = [r for r in p["runs"] if r["id"] == pos_id and r["condition"] == condition and r["run"] == 0]
    return {"position": pos, "condition": condition, "verdicts": verdicts}


# ---------- Interactive chess & live Stockfish oracle endpoints ----------

@app.post("/api/position", tags=["Oracle"])
def api_validate_position(req: PositionRequest):
    b = board_from(req.fen)
    return {
        "fen": b.fen(),
        "turn": "white" if b.turn else "black",
        "over": b.is_game_over(),
        "legal": [{"uci": m.uci(), "san": b.san(m)} for m in b.legal_moves],
    }


@app.post("/api/pgn", tags=["Oracle"])
def api_parse_pgn(req: PgnRequest):
    g = chess.pgn.read_game(io.StringIO(req.pgn))
    if g is None or not list(g.mainline_moves()):
        raise HTTPException(400, "No moves found in this PGN.")
    if g.errors:
        raise HTTPException(400, f"The PGN has an illegal or unreadable move: {g.errors[0]}")
    b, plies = g.board(), []
    for m in g.mainline_moves():
        plies.append({"fen": b.fen(), "uci": m.uci(), "san": b.san(m), "no": b.fullmove_number, "white": b.turn})
        b.push(m)
    return {"title": f"{g.headers.get('White', '?')} vs {g.headers.get('Black', '?')}", "plies": plies}


def _analyse_position(fen: str, uci: str) -> dict[str, Any]:
    b = board_from(fen)
    try:
        played = chess.Move.from_uci(uci.strip())
    except ValueError:
        raise HTTPException(400, "Not a valid UCI move.")
    if played not in b.legal_moves:
        raise HTTPException(400, "That move is not legal in this position.")
    n = b.legal_moves.count()
    if n < 2:
        raise HTTPException(400, "Only one legal move here, so there is nothing to compare.")

    def run(o: Oracle):
        scan = []
        for i in o.engine.analyse(b, chess.engine.Limit(nodes=LIVE_NODES), multipv=n, game=object()):
            s = i["score"].pov(b.turn)
            cp = s.score() if s.mate() is None else (CP_CAP if s.mate() > 0 else -CP_CAP)
            scan.append({"uci": i["pv"][0].uci(), "cp": cp, "mate": s.mate(), "win": win_percent(cp)})
        scan.sort(key=sort_key)
        free = o.search(b, LIVE_NODES)["uci"]
        chosen = list(dict.fromkeys([free, played.uci()]))
        for name in ("good", "inaccuracy", "mistake", "blunder"):
            chosen += [r["uci"] for r in scan if r["uci"] not in chosen and band(scan[0]["win"] - r["win"]) == name][:1]
        chosen += [r["uci"] for r in scan if r["uci"] not in chosen]
        return [o.search(b, LIVE_NODES, chess.Move.from_uci(u)) for u in chosen[:5]], o.name

    rows, name = with_engine(run)
    best = max(r["win"] for r in rows)
    order = [r["uci"] for r in sorted(rows, key=sort_key)]
    pid = "live_" + uuid.uuid4().hex[:8]
    rows.sort(key=lambda r: hash((pid, r["uci"])))
    cands = [
        {
            "key": "ABCDE"[k],
            "san": b.san(chess.Move.from_uci(r["uci"])),
            **r,
            "loss": round(best - r["win"], 3),
            "band": band(best - r["win"]),
            "rank": order.index(r["uci"]) + 1,
        }
        for k, r in enumerate(rows)
    ]
    pos = {
        "id": pid,
        "stratum": "live",
        "fen": b.fen(),
        "turn": "white" if b.turn else "black",
        "played": played.uci(),
        "best": order[0],
        "candidates": cands,
        "engine": name,
        "nodes": LIVE_NODES,
    }
    _cache_live(pid, pos)
    return pos


@app.post("/api/analyse", tags=["Oracle"])
@app.post("/api/verify/position", tags=["Verification"])
def api_analyse(req: AnalyseRequest):
    """Score a move and up to 4 contrasting alternatives with Stockfish 18."""
    return _analyse_position(req.fen, req.uci)


# ---------- Verification endpoints (Rationale, BYOK Live Judge, Custom Trace) ----------

@app.post("/api/verify/rationale", tags=["Verification"])
def api_verify_rationale(req: RationaleRequest):
    """Symbolically verify every chess move cited in a judge's free-text rationale using python-chess."""
    try:
        return verify_rationale_detail(req.fen, req.justification)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/verify/live", tags=["Verification"])
def api_verify_live(req: ByokVerifyRequest):
    """Stateless BYOK live verification: query any LLM judge with your own API key and verify against Stockfish."""
    if req.condition not in CONDITIONS or req.condition == "probe":
        raise HTTPException(400, f"Unsupported condition '{req.condition}'. Use one of: base, reverse, uci, mirror, pv.")
    pos = None
    if req.position_id:
        pos = LIVE.get(req.position_id) or BY_ID.get(req.position_id)
        if not pos:
            raise HTTPException(404, f"Unknown position_id '{req.position_id}'.")
    elif req.fen and req.uci:
        pos = _analyse_position(req.fen, req.uci)
    else:
        raise HTTPException(400, "Provide either 'position_id' or both 'fen' and 'uci'.")

    try:
        verdict = ask_byok(
            pos,
            provider=req.provider,
            model=req.model,
            api_key=req.api_key,
            base_url=req.base_url,
            condition=req.condition,
            custom_prompt=req.custom_prompt,
            effort=req.effort,
            allow_local=ALLOW_LOCAL_BYOK,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(502, f"Judge call failed: {str(e)[:300]}")
    return {"position": pos, "verdict": verdict}


@app.post("/api/verify/trace", tags=["Verification"])
def api_verify_trace(req: TraceUploadRequest):
    """Verify an uploaded JSONL trace of your own LLM judge across VeriChess's 300 positions."""
    if len(req.jsonl.encode("utf-8")) > 10 * 1024 * 1024:
        raise HTTPException(413, "Trace file exceeds the 10 MB limit.")
    get_payload()
    try:
        return verify_uploaded_trace(
            req.jsonl,
            label=req.label,
            color=req.color,
            positions=POSITIONS,
            positions_by_id=BY_ID,
            stable=_STABLE_IDS,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/template/trace", response_class=PlainTextResponse, tags=["Verification"])
def api_sample_trace(n: int = Query(30, ge=5, le=100)):
    """Return a ready-to-test synthetic custom judge JSONL trace (noisy heuristic baseline) for one-click upload testing."""
    import random

    rng = random.Random(42)
    lines = []
    # Sample evenly across strata so every category appears in the preview
    stride = max(1, len(POSITIONS) // n)
    sample_pos = POSITIONS[::stride][:n]
    for p in sample_pos:
        scores = {}
        for c in p["candidates"]:
            noise = rng.gauss(0, 34 if p["stratum"] == "sacrifice" else 24)
            val = max(0, min(100, round(100 - c["loss"] + noise)))
            scores[c["key"]] = val
        ranking = sorted(scores, key=lambda k: (-scores[k], k))
        top = next(c for c in p["candidates"] if c["key"] == ranking[0])
        extra = ""
        if top["loss"] >= 10:
            # Find a syntactically valid SAN move that is genuinely ungrounded on this board
            b = chess.Board(p["fen"])
            for fake in ("Qxh8#", "Rxa8+", "Bxf7+", "Nxg7+", "Kh6"):
                if not spans(p["fen"], fake):
                    continue
                extra = f" Follow-up {fake} seals the advantage."
                break
        rec = {
            "id": p["id"],
            "condition": "base",
            "run": 0,
            "scores": scores,
            "ranking": ranking,
            "confidence": min(99, max(55, round(scores[ranking[0]] * 0.85 + 15))),
            "justification": f"{top['san']} appears strongest in this {p['stratum']} position by seizing the initiative.{extra}",
        }
        lines.append(json.dumps(rec))
    return "\n".join(lines) + "\n"


@app.post("/api/judge", tags=["Legacy"])
def api_judge(id: str = Body(), judge: str = Body(), condition: str = Body("base")):
    if not A.live_judges:
        raise HTTPException(503, "Operator live judging is off. Use /api/verify/live with your own API key (BYOK).")
    pos = LIVE.get(id) or BY_ID.get(id)
    if not pos or judge not in JUDGES or condition not in CONDITIONS or condition == "probe":
        raise HTTPException(404, "Unknown position, judge or condition.")
    r = ask(judge, pos, condition, timeout=600)
    if "error" in r:
        raise HTTPException(502, f"{JUDGES[judge]['label']} gave no usable answer: {r['error'][:200]}")
    marks = spans(pos["fen"], r.get("justification") or "")
    return {**{k: v for k, v in r.items() if k not in ("raw", "usage")}, "run": 0, "unplayable": marks}


@app.get("/pieces/{name}.svg", tags=["Assets"])
def piece_svg(name: str):
    try:
        p = chess.Piece.from_symbol(name[1].upper() if name[0] == "w" else name[1].lower())
    except (IndexError, ValueError):
        raise HTTPException(404)
    return Response(chess.svg.piece(p), media_type="image/svg+xml", headers={"cache-control": "public, max-age=86400"})


app.mount("/", StaticFiles(directory=ROOT / "app" / "static", html=True))


def run_server(argv: list[str] | None = None):
    global A, LIVE_NODES, _PAYLOAD_CACHE
    if argv is not None:
        A = parse_args(argv)
        LIVE_NODES = A.live_nodes
        _PAYLOAD_CACHE = None
    if A.export:
        pathlib.Path(A.export).write_text(json.dumps(get_payload()))
        print("wrote", A.export)
        return
    t0 = time.time()
    get_payload()
    print(f"VeriChess ready: {len(POSITIONS)} positions cached in {time.time() - t0:.2f}s (engine={A.engine or 'off'})", flush=True)
    if A.engine:
        threading.Thread(target=lambda: with_engine(lambda o: None), daemon=True).start()
    uvicorn.run(app, host=A.host, port=A.port, log_level="warning")


if __name__ == "__main__":
    run_server()

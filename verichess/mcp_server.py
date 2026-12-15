"""Zero-dependency stdio MCP server exposing VeriChess verification tools to AI agents."""
from __future__ import annotations

import json
import sys
from typing import Any

from .client import VeriChessClient

TOOLS = [
    {
        "name": "verichess_get_report",
        "description": "Retrieve the 4-dimensional verification report (outcome accuracy, symbolic rationale ungrounded rate, calibration, perturbation excess, and board-reading probes) for all benchmarked LLM judges.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "verichess_list_positions",
        "description": "Browse or filter the 300 Stockfish-verified chess benchmark positions by category (mate, sacrifice, quiet_move, tactic, positional, endgame) or side to move.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "stratum": {"type": "string", "description": "Optional category filter"},
                "turn": {"type": "string", "enum": ["white", "black"]},
                "limit": {"type": "integer", "default": 10, "minimum": 1, "maximum": 50},
            },
        },
    },
    {
        "name": "verichess_verify_position",
        "description": "Score a chess move and contrasting alternatives against the live Stockfish 18 oracle on VeriChess.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "fen": {"type": "string", "description": "Board position in FEN notation"},
                "uci": {"type": "string", "description": "Legal move in UCI notation, e.g. e2e4"},
            },
            "required": ["fen", "uci"],
        },
    },
    {
        "name": "verichess_verify_rationale",
        "description": "Symbolically verify every chess move cited in an LLM judge's free-text rationale using python-chess rules.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "fen": {"type": "string", "description": "Board position in FEN notation"},
                "justification": {"type": "string", "description": "Free-text rationale explaining move rankings"},
            },
            "required": ["fen", "justification"],
        },
    },
]


def _send(msg: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def _call_tool(client: VeriChessClient, name: str, args: dict[str, Any]) -> dict[str, Any]:
    if name == "verichess_get_report":
        return client.report()
    if name == "verichess_list_positions":
        return client.positions(stratum=args.get("stratum"), turn=args.get("turn"), limit=int(args.get("limit", 10)))
    if name == "verichess_verify_position":
        return client.verify_position(args["fen"], args["uci"])
    if name == "verichess_verify_rationale":
        return client.verify_rationale(args["fen"], args["justification"])
    raise ValueError(f"Unknown tool: {name}")


def run_mcp(api_url: str = "https://stevenkaseiyo-verichess.hf.space") -> None:
    client = VeriChessClient(api_url)
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        rid = req.get("id")
        method = req.get("method", "")
        if method == "notifications/initialized" or rid is None:
            continue
        try:
            if method == "initialize":
                result = {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "verichess", "version": "1.0.0"},
                }
            elif method == "tools/list":
                result = {"tools": TOOLS}
            elif method == "tools/call":
                params = req.get("params") or {}
                out = _call_tool(client, params.get("name", ""), params.get("arguments") or {})
                result = {"content": [{"type": "text", "text": json.dumps(out, indent=2)}]}
            elif method == "ping":
                result = {}
            else:
                _send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": f"Method not found: {method}"}})
                continue
            _send({"jsonrpc": "2.0", "id": rid, "result": result})
        except Exception as e:
            _send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32000, "message": str(e)}})

"""VeriChess command-line interface."""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

from .client import VeriChessClient
from .mcp_server import run_mcp

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="verichess", description="VeriChess: Verifiable Testbed for LLM-as-a-Judge via Chess")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_srv = sub.add_parser("serve", help="Run the local VeriChess web app and REST API")
    p_srv.add_argument("--host", default="127.0.0.1")
    p_srv.add_argument("--port", type=int, default=7860)
    p_srv.add_argument("--engine", default="")

    p_tr = sub.add_parser("verify-trace", help="Verify a local JSONL judge trace against the 300-position benchmark")
    p_tr.add_argument("jsonl", help="Path to judge trace JSONL file")
    p_tr.add_argument("--label", default="Custom Judge")
    p_tr.add_argument("--positions", default=str(ROOT / "data" / "positions_v1_300.jsonl"))
    p_tr.add_argument("--api", default="", help="Optional remote VeriChess API URL (runs locally if omitted)")

    p_rat = sub.add_parser("check-rationale", help="Symbolically verify move mentions in a free-text rationale")
    p_rat.add_argument("--fen", required=True)
    p_rat.add_argument("--text", required=True)
    p_rat.add_argument("--api", default="", help="Optional remote VeriChess API URL (runs locally if omitted)")

    p_rep = sub.add_parser("report", help="Fetch the 4D verification report from a VeriChess server")
    p_rep.add_argument("--api", default="https://stevenkaseiyo-verichess.hf.space")

    p_mcp = sub.add_parser("mcp", help="Start the stdio MCP server for AI agents")
    p_mcp.add_argument("--api", default="https://stevenkaseiyo-verichess.hf.space")

    args = ap.parse_args(argv)

    if args.cmd == "serve":
        sys.path.insert(0, str(ROOT / "app"))
        import server as srv

        srv_args = ["--host", args.host, "--port", str(args.port)]
        if args.engine:
            srv_args += ["--engine", args.engine]
        srv.run_server(srv_args)
    elif args.cmd == "verify-trace":
        text = pathlib.Path(args.jsonl).read_text(encoding="utf-8")
        if args.api:
            out = VeriChessClient(args.api).verify_trace(text, label=args.label)
        else:
            sys.path.insert(0, str(ROOT / "scripts"))
            from verify_trace import verify_uploaded_trace

            positions = [json.loads(l) for l in open(args.positions)]
            by_id = {p["id"]: p for p in positions}
            out = verify_uploaded_trace(text, label=args.label, color="#0d9488", positions=positions, positions_by_id=by_id)
        print(json.dumps({k: v for k, v in out.items() if k != "runs"}, indent=2))
    elif args.cmd == "check-rationale":
        if args.api:
            out = VeriChessClient(args.api).verify_rationale(args.fen, args.text)
        else:
            sys.path.insert(0, str(ROOT / "scripts"))
            from verify_trace import verify_rationale_detail

            out = verify_rationale_detail(args.fen, args.text)
        print(json.dumps(out, indent=2))
    elif args.cmd == "report":
        print(json.dumps(VeriChessClient(args.api).report(), indent=2))
    elif args.cmd == "mcp":
        run_mcp(args.api)


if __name__ == "__main__":
    main()

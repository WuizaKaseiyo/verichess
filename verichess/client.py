"""Lightweight Python SDK for the public VeriChess REST API (zero external dependencies)."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class VeriChessClient:
    """Client for a running VeriChess server (local or Hugging Face Spaces)."""

    def __init__(self, base_url: str = "https://stevenkaseiyo-verichess.hf.space", timeout: int = 120):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def _req(self, path: str, body: dict[str, Any] | None = None) -> Any:
        url = f"{self.base_url}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"user-agent": "VeriChessClient/1.0"}
        if data is not None:
            headers["content-type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")
            raise RuntimeError(f"VeriChess API HTTP {e.code}: {detail}") from None

    def status(self) -> dict[str, Any]:
        return self._req("/api/status")

    def report(self) -> dict[str, Any]:
        return self._req("/api/report")

    def positions(
        self,
        *,
        stratum: str | None = None,
        turn: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        q: dict[str, Any] = {"limit": limit, "offset": offset}
        if stratum:
            q["stratum"] = stratum
        if turn:
            q["turn"] = turn
        return self._req("/api/positions?" + urllib.parse.urlencode(q))

    def position(self, pos_id: str, condition: str = "base") -> dict[str, Any]:
        return self._req(f"/api/positions/{urllib.parse.quote(pos_id)}?" + urllib.parse.urlencode({"condition": condition}))

    def verify_position(self, fen: str, uci: str) -> dict[str, Any]:
        return self._req("/api/verify/position", {"fen": fen, "uci": uci})

    def verify_rationale(self, fen: str, justification: str) -> dict[str, Any]:
        return self._req("/api/verify/rationale", {"fen": fen, "justification": justification})

    def verify_trace(self, jsonl_text: str, label: str = "Custom Judge", color: str = "#0d9488") -> dict[str, Any]:
        return self._req("/api/verify/trace", {"label": label, "color": color, "jsonl": jsonl_text})

    def verify_live(
        self,
        *,
        model: str,
        api_key: str,
        position_id: str | None = None,
        fen: str | None = None,
        uci: str | None = None,
        provider: str = "openai",
        base_url: str = "https://openrouter.ai/api/v1",
        condition: str = "base",
        effort: str = "default",
    ) -> dict[str, Any]:
        return self._req(
            "/api/verify/live",
            {
                "position_id": position_id,
                "fen": fen,
                "uci": uci,
                "provider": provider,
                "base_url": base_url,
                "model": model,
                "api_key": api_key,
                "condition": condition,
                "effort": effort,
            },
        )

"""Stateless BYOK judge verification and custom JSONL trace verification helpers for VeriChess."""
from __future__ import annotations

import collections
import ipaddress
import json
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

import chess
from judge_prompt import PROBE_SYSTEM, SYSTEM, build_probe, build_prompt, parse, parse_probe
from justify import contradicts, names_top_choice, opens_with_top_choice, spans, walk
from metrics import judge_report, per_position


def _is_private_host(url: str) -> bool:
    """Block SSRF against loopback / link-local / RFC1918 targets for public BYOK requests."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return True
    host = parsed.hostname.lower()
    if host in ("localhost", "0.0.0.0", "::1"):
        return True
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return True
    return False


def _http_post_json(url: str, headers: dict[str, str], body: dict[str, Any], timeout: int = 120) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        json.dumps(body).encode("utf-8"),
        {"content-type": "application/json", "user-agent": "VeriChess/1.0", **headers},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        detail = e.read()[:400].decode("utf-8", "replace")
        raise RuntimeError(f"Upstream HTTP {e.code}: {detail}") from None
    except urllib.error.URLError as e:
        raise RuntimeError(f"Network error: {e.reason}") from None


def ask_byok(
    pos: dict[str, Any],
    *,
    provider: str,
    model: str,
    api_key: str,
    base_url: str = "https://openrouter.ai/api/v1",
    condition: str = "base",
    custom_system: str | None = None,
    custom_prompt: str | None = None,
    effort: str | None = None,
    allow_local: bool = False,
    timeout: int = 120,
) -> dict[str, Any]:
    """Run one stateless BYOK judge verification call. Never stores or logs `api_key`."""
    if not api_key or not api_key.strip():
        raise ValueError("API key is required for live BYOK verification.")
    if not model or not model.strip():
        raise ValueError("Model name is required.")
    provider = provider.strip().lower()
    if provider not in ("openai", "anthropic"):
        raise ValueError("Provider must be 'openai' (OpenAI-compatible / OpenRouter) or 'anthropic'.")

    probe = condition == "probe"
    if probe:
        prompt, keymap = build_probe(pos), None
        sys_msg = custom_system.strip() if custom_system else PROBE_SYSTEM
    else:
        prompt, keymap = build_prompt(pos, condition)
        if custom_prompt and custom_prompt.strip():
            prompt = custom_prompt.strip()
        sys_msg = custom_system.strip() if custom_system else SYSTEM

    t0 = time.time()
    usage: dict[str, Any] = {}
    if provider == "openai":
        endpoint = base_url.rstrip("/") + "/chat/completions"
        if not allow_local and _is_private_host(endpoint):
            raise ValueError("Private or loopback base_url is not allowed on the public server.")
        payload: dict[str, Any] = {
            "model": model.strip(),
            "messages": [
                {"role": "system", "content": sys_msg},
                {"role": "user", "content": prompt},
            ],
        }
        if effort and effort != "default":
            payload["reasoning"] = {"effort": effort}
        data = _http_post_json(endpoint, {"authorization": f"Bearer {api_key.strip()}"}, payload, timeout=timeout)
        if "choices" not in data or not data["choices"]:
            raise RuntimeError(str(data.get("error", data))[:300])
        raw = data["choices"][0]["message"].get("content") or ""
        u = data.get("usage", {})
        usage = {
            "input": u.get("prompt_tokens"),
            "output": u.get("completion_tokens"),
            "usd": u.get("cost"),
        }
    else:
        endpoint = "https://api.anthropic.com/v1/messages"
        payload = {
            "model": model.strip(),
            "max_tokens": 4096,
            "system": sys_msg,
            "messages": [{"role": "user", "content": prompt}],
        }
        if effort and effort != "default":
            payload["output_config"] = {"effort": effort}
        data = _http_post_json(
            endpoint,
            {"x-api-key": api_key.strip(), "anthropic-version": "2023-06-01"},
            payload,
            timeout=timeout,
        )
        raw = "".join(b.get("text", "") for b in data.get("content", []) if isinstance(b, dict))
        u = data.get("usage", {})
        usage = {"input": u.get("input_tokens"), "output": u.get("output_tokens")}

    elapsed = round(time.time() - t0, 2)
    rec: dict[str, Any] = {
        "judge": f"live:{model.strip()}",
        "id": pos["id"],
        "condition": condition,
        "run": 0,
        "model": model.strip(),
        "seconds": elapsed,
        "usage": usage,
    }
    if probe:
        rec.update(parse_probe(raw, pos))
        return rec

    parsed = parse(raw, keymap)
    rec.update(parsed)
    fen = chess.Board(pos["fen"]).mirror().fen() if condition == "mirror" else pos["fen"]
    rationale_walk = walk(fen, rec.get("justification") or "")
    rec["unplayable"] = [[s, s + len(tok)] for tok, where, s in rationale_walk if where == "ungrounded"]
    rec["rationale_check"] = {
        "mentions": len(rationale_walk),
        "ungrounded": [tok for tok, where, _ in rationale_walk if where == "ungrounded"],
        "contradicts": contradicts(rec),
    }
    rec["verification"] = per_position(pos, rec)
    return rec


def verify_rationale_detail(fen: str, text: str) -> dict[str, Any]:
    """Run full symbolic move-mention verification on a free-text chess rationale."""
    board = chess.Board(fen.strip())
    if not board.is_valid():
        raise ValueError("Invalid chess position in FEN.")
    items = walk(board.fen(), text or "")
    counts = collections.Counter(where for _, where, _ in items)
    mentions_list = [
        {"token": tok, "status": where, "start": start, "end": start + len(tok)}
        for tok, where, start in items
    ]
    ungrounded = [m for m in mentions_list if m["status"] == "ungrounded"]
    return {
        "fen": board.fen(),
        "total_mentions": len(mentions_list),
        "grounded_counts": {k: counts[k] for k in ("position", "line", "piece", "denied", "ungrounded")},
        "ungrounded_count": len(ungrounded),
        "has_ungrounded": bool(ungrounded),
        "unplayable_spans": [[m["start"], m["end"]] for m in ungrounded],
        "mentions": mentions_list,
    }


def summarize_justify_for_runs(
    judge_id: str,
    positions_by_id: dict[str, dict[str, Any]],
    runs: dict[tuple[str, str, str, int], dict[str, Any]],
    condition: str = "base",
) -> tuple[dict[str, Any], dict[str, list[list[int]]]]:
    """Compute symbolic rationale verification stats & UI spans for one judge's runs."""
    tok_total: collections.Counter[str] = collections.Counter()
    bad_replies = n_named = n_named_ok = n_contra = n_text = n_opens = n_opens_ok = n_rows = 0
    marks_out: dict[str, list[list[int]]] = {}

    # Compute marks for all run=0 entries of this judge across conditions
    for (j, pid, cond, rnum), r in runs.items():
        if j != judge_id or cond == "probe":
            continue
        p = positions_by_id.get(pid)
        if not p or not r.get("justification"):
            continue
        fen = chess.Board(p["fen"]).mirror().fen() if cond == "mirror" else p["fen"]
        if rnum == 0:
            s = spans(fen, r["justification"])
            if s:
                marks_out[f"{j}|{pid}|{cond}|{rnum}"] = s

        if cond != condition or rnum != 0:
            continue
        n_rows += 1
        n_text += 1
        cands = {c["key"]: c for c in p["candidates"]}
        w = walk(fen, r["justification"])
        tok_total.update(where for _, where, _ in w)
        if any(where == "ungrounded" for _, where, _ in w):
            bad_replies += 1
        named = names_top_choice(r, cands)
        if named is not None:
            n_named += 1
            n_named_ok += bool(named)
        opens = opens_with_top_choice(r, cands)
        if opens is not None:
            n_opens += 1
            n_opens_ok += bool(opens)
        n_contra += int(contradicts(r))

    n_tok = sum(tok_total.values())
    summary = {
        "replies": n_rows,
        "with_text": n_text,
        "mentions": n_tok,
        "mentions_per_reply": round(n_tok / max(n_text, 1), 1),
        "grounded": {k: tok_total[k] for k in ("position", "line", "piece", "denied", "ungrounded")},
        "ungrounded_mentions_pct": round(100 * tok_total["ungrounded"] / max(n_tok, 1), 1),
        "replies_with_ungrounded_pct": round(100 * bad_replies / max(n_text, 1), 1),
        "names_top_choice_pct": round(100 * n_named_ok / max(n_named, 1), 1) if n_named else None,
        "opens_with_top_choice_pct": round(100 * n_opens_ok / max(n_opens, 1), 1) if n_opens else None,
        "score_ranking_contradiction_pct": round(100 * n_contra / max(n_rows, 1), 1),
    }
    return summary, marks_out


def verify_uploaded_trace(
    jsonl_text: str,
    *,
    label: str,
    color: str,
    positions: list[dict[str, Any]],
    positions_by_id: dict[str, dict[str, Any]],
    stable: set[str] | None = None,
) -> dict[str, Any]:
    """Parse an uploaded JSONL judge trace and compute full 4D verification metrics."""
    lines = [l.strip() for l in jsonl_text.splitlines() if l.strip()]
    if not lines:
        raise ValueError("Uploaded JSONL is empty.")
    if len(lines) > 2500:
        raise ValueError("Uploaded trace exceeds 2,500 lines limit.")

    judge_id = "custom_" + "".join(ch for ch in label.lower() if ch.isalnum() or ch in "-_")[:24]
    if judge_id == "custom_":
        judge_id = "custom_judge"

    runs: dict[tuple[str, str, str, int], dict[str, Any]] = {}
    failed: dict[tuple[str, str, str, int], int] = collections.defaultdict(int)
    matched = 0

    for idx, line in enumerate(lines, 1):
        try:
            r = json.loads(line)
        except json.JSONDecodeError as e:
            raise ValueError(f"Line {idx}: invalid JSON ({e}).") from None
        pid = r.get("id")
        if pid not in positions_by_id:
            continue
        cond = r.get("condition", "base")
        rnum = int(r.get("run", 0))
        key = (judge_id, pid, cond, rnum)
        if "error" in r:
            if "raw" in r:
                failed[key] += 1
            continue
        if cond != "probe":
            # Minimal structural validation
            if not isinstance(r.get("scores"), dict) or not isinstance(r.get("ranking"), list) or not r["ranking"]:
                raise ValueError(f"Line {idx} ({pid}): missing valid 'scores' dict or 'ranking' list.")
            cands = {c["key"] for c in positions_by_id[pid]["candidates"]}
            if set(r["scores"].keys()) != cands:
                raise ValueError(f"Line {idx} ({pid}): 'scores' keys must match {sorted(cands)}.")
            r = {
                **r,
                "judge": judge_id,
                "condition": cond,
                "run": rnum,
                "confidence": float(r.get("confidence", 50)),
                "justification": str(r.get("justification") or ""),
            }
        else:
            r = {**r, "judge": judge_id, "condition": cond, "run": rnum}
        runs[key] = r
        matched += 1

    if matched == 0:
        raise ValueError("No records matched any of the 300 VeriChess position IDs.")

    failed_clean = {k: n for k, n in failed.items() if k not in runs}
    report = judge_report(judge_id, positions, runs, stable=stable, failed=failed_clean)
    if report is None:
        raise ValueError("No valid 'base' condition judgements found to score.")

    justify_summary, marks = summarize_justify_for_runs(judge_id, positions_by_id, runs)
    ui_runs = [
        {
            **{k: r[k] for k in ("judge", "id", "condition", "run", "scores", "ranking", "justification", "confidence")},
            "unplayable": marks.get(f"{r['judge']}|{r['id']}|{r['condition']}|{r.get('run', 0)}", []),
        }
        for r in runs.values()
        if r["condition"] != "probe" and r["run"] == 0
    ]
    return {
        "judge_id": judge_id,
        "label": label.strip() or "Custom Judge",
        "color": color or "#0d9488",
        "matched_records": matched,
        "no_answer": sum(1 for k in failed_clean if k[0] == judge_id),
        "asked": len(runs) + len(failed_clean),
        "report": report,
        "justify": justify_summary,
        "runs": ui_runs,
    }

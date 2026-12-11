"""Which account and model a new Claude starts on: `claude-history route [--account ID] [--model M] [--effort E]`.

Prints one JSON object: the account (id and CLAUDE_CONFIG_DIR), model, effort, the policy's reason, and
each account's plan usage. Accounts are the ~/.claude and ~/.claude-* config directories (`~/.claude-b` is
id `b`); the policy is `launch_policy`.

Plan usage comes from the endpoint Claude Code's /usage screen reads: GET /api/oauth/usage with the OAuth
token Claude Code keeps in the macOS Keychain. The User-Agent must say claude-code/<version>, or the request
lands in a bucket that 429s persistently.
"""

import argparse
import contextlib
import hashlib
import json
import logging
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import httpx

from history import launch_policy
from history.launch_policy import AccountUsage, Meter

log = logging.getLogger(__name__)

CACHE = Path.home() / ".cache" / "claude-history" / "route-usage.json"
REFRESH_S = 300.0
# Failed fetches retry sooner: after a wake the network is often not up for the first attempt.
RETRY_S = 60.0
EFFORTS = ("low", "medium", "high", "xhigh", "max")
_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"

# (response field, meter key, label); a null field (no Opus meter on this plan) is skipped.
_PLAN_METERS = [
    ("five_hour", "session", "Current session"),
    ("seven_day", "week_all", "Current week (all models)"),
    ("seven_day_opus", "week_opus", "Current week (Opus only)"),
    ("seven_day_sonnet", "week_sonnet", "Current week (Sonnet only)"),
]
_KNOWN_FIELDS = {f for f, _, _ in _PLAN_METERS} | {"extra_usage"}
_warned_unknown: set[str] = set()


def accounts(home: Path) -> dict[str, str]:
    """Account id -> CLAUDE_CONFIG_DIR, "" for the default login."""
    found = {"default": ""}
    for d in sorted(home.glob(".claude-*")):
        if (d / ".claude.json").exists():
            found[d.name.removeprefix(".claude-")] = str(d)
    return found


def keychain_item(config_dir: str) -> str:
    """Claude Code names an account's credential by its config dir: the default uses the bare name, any other
    appends sha256(CLAUDE_CONFIG_DIR)[:8] (verified: /Users/tom/.claude-b -> -f79ff3dd returned account B)."""
    if not config_dir:
        return "Claude Code-credentials"
    return f"Claude Code-credentials-{hashlib.sha256(config_dir.encode()).hexdigest()[:8]}"


def _token(config_dir: str) -> str | None:
    """None when missing or expired: a running Claude Code session refreshes it, never this."""
    try:
        out = subprocess.run(
            ["security", "find-generic-password", "-s", keychain_item(config_dir), "-w"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        creds = json.loads(out.stdout)["claudeAiOauth"]
        return creds["accessToken"] if creds.get("expiresAt", 0) / 1000 > time.time() else None
    except Exception:
        return None


def _user_agent() -> str:
    try:
        out = subprocess.run(["claude", "--version"], capture_output=True, text=True, timeout=10).stdout
        m = re.search(r"(\d+\.\d+\.\d+)", out)
        version = m.group(1) if m else "2.0.0"
    except Exception:
        # Raycast's PATH may not find `claude`; a plausible version still lands in the friendly bucket.
        version = "2.0.0"
    return f"claude-code/{version}"


def _resets_at(entry: dict) -> int | None:
    rs = entry.get("resets_at")
    if isinstance(rs, str):
        with contextlib.suppress(ValueError):
            return int(datetime.fromisoformat(rs).timestamp())
    return None


def parse_plan_usage(data: dict) -> AccountUsage:
    # Unreleased meters arrive as null codename fields; one going live is worth a warning, not silence.
    for field, entry in data.items():
        if (
            field not in _KNOWN_FIELDS | _warned_unknown
            and isinstance(entry, dict)
            and entry.get("utilization") is not None
        ):
            _warned_unknown.add(field)
            log.warning("usage endpoint has live unmapped meter %r: %s", field, entry)
    meters: dict[str, Meter] = {}
    for field, key, label in _PLAN_METERS:
        entry = data.get(field)
        if not isinstance(entry, dict) or entry.get("utilization") is None:
            continue
        u = float(entry["utilization"])
        meters[key] = {"label": label, "percent": round(u), "utilization": u, "resets_at": _resets_at(entry)}
    # Per-model weekly sub-limits (Fable's) come in `limits`, not as top-level fields. `is_active` means
    # "binding right now", so it stays False while usage builds below the cap: any usage shows the meter.
    for lim in data.get("limits", []):
        model = ((lim.get("scope") or {}).get("model") or {}).get("display_name")
        pct = float(lim.get("percent") or 0)
        if not model or not (lim.get("is_active") or pct > 0):
            continue
        slug = re.sub(r"[^a-z0-9]+", "_", model.lower()).strip("_")
        meters[f"week_{slug}"] = {
            "label": f"Current week ({model} only)",
            "percent": round(pct),
            "utilization": pct,
            "resets_at": _resets_at(lim),
        }
    return {"available": bool(meters), "meters": meters}


def fetch_plan_usage(config_dir: str) -> AccountUsage | None:
    token = _token(config_dir)
    if not token:
        log.warning("plan usage: no valid OAuth token in keychain (%s)", keychain_item(config_dir))
        return None
    try:
        resp = httpx.get(
            _USAGE_URL,
            headers={
                "Authorization": f"Bearer {token}",
                "anthropic-beta": "oauth-2025-04-20",
                "User-Agent": _user_agent(),
            },
            timeout=10,
        )
        resp.raise_for_status()
        return parse_plan_usage(resp.json())
    except Exception as e:
        log.warning("plan usage fetch failed: %r", e)
        return None


def plan_usage(accts: dict[str, str], now: float, cache: Path = CACHE, fetch=fetch_plan_usage) -> dict:
    """Each account's usage, refetched at most every REFRESH_S: the endpoint 429s readily and the menu bar asks
    every minute. A failed fetch keeps the last good usage and retries after RETRY_S."""
    try:
        entries = json.loads(cache.read_text())
    except (OSError, ValueError):
        entries = {}
    fetched = False
    for aid, config_dir in accts.items():
        entry = entries.get(aid) or {}
        if now - entry.get("checked_at", 0) < (REFRESH_S if entry.get("ok") else RETRY_S):
            continue
        got = fetch(config_dir)
        if got:
            got["fetched_at"] = int(now)
        entries[aid] = {"checked_at": now, "ok": bool(got), "usage": got or entry.get("usage")}
        fetched = True
    if fetched:
        # Atomic: a concurrent run reading a half-written file would drop every account's last good usage.
        cache.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps(entries))
        os.replace(tmp, cache)
    return {aid: _reset_passed(e["usage"], now) for aid, e in entries.items() if aid in accts and e.get("usage")}


def _reset_passed(usage: AccountUsage, now: float) -> AccountUsage:
    """A meter whose reset time has passed is at zero, whatever the cache says. Without this, an unused account
    cached at a wall stays walled for good: its token expires, every refetch fails, and no auto launch ever
    goes there to refresh it."""
    meters = {
        key: m if (m.get("resets_at") or now + 1) > now else {**m, "percent": 0, "utilization": 0.0, "resets_at": None}
        for key, m in usage.get("meters", {}).items()
    }
    return {**usage, "meters": meters}


def route(argv: list[str], home: Path, now: float, **usage_kw) -> dict:
    accts = accounts(home)
    p = argparse.ArgumentParser(prog="claude-history route")
    p.add_argument("--account", choices=list(accts))
    p.add_argument("--model")
    p.add_argument("--effort", choices=EFFORTS)
    args = p.parse_args(argv)
    plan = plan_usage(accts, now, **usage_kw)
    launch = launch_policy.choose(
        launch_policy.LaunchInputs(
            accounts=tuple(accts),
            usage=plan,
            account_arg=args.account,
            model_arg=args.model,
        )
    )
    return {
        "account": launch.account,
        "config_dir": accts.get(launch.account, ""),
        "model": launch.model,
        "effort": args.effort,
        "reason": launch.reason,
        "usage": plan,
    }


def main(argv: list[str]) -> int:
    json.dump(route(argv, Path.home(), time.time()), sys.stdout)
    return 0

"""`claude-history route`: accounts, plan usage (parse, cache) and the launch it picks."""

from history import route
from history.route import parse_plan_usage

NOW = 1_800_000_000.0


def test_parse_plan_usage_empty_input_returns_unavailable():
    """parse_plan_usage on {} returns {'available': False, 'meters': {}}."""
    out = parse_plan_usage({})
    assert out == {"available": False, "meters": {}}


def test_parse_plan_usage_maps_meters_and_skips_nulls():
    """Real response shape: present meters map to dashboard keys with epoch
    reset timestamps; null meters (no Opus meter on this plan) are skipped."""
    sample = {
        "five_hour": {"utilization": 52.0, "resets_at": "2026-06-11T18:39:59.916459+00:00"},
        "seven_day": {"utilization": 43.0, "resets_at": "2026-06-14T13:59:59.916478+00:00"},
        "seven_day_opus": None,
        "seven_day_sonnet": {"utilization": 0.0, "resets_at": "2026-06-14T14:00:00.916486+00:00"},
        "extra_usage": {"is_enabled": False},
    }
    out = parse_plan_usage(sample)
    assert out["available"] is True
    assert set(out["meters"].keys()) == {"session", "week_all", "week_sonnet"}
    sess = out["meters"]["session"]
    assert sess["label"] == "Current session"
    assert sess["percent"] == 52
    assert sess["resets_at"] == 1781203199  # 2026-06-11T18:39:59Z
    # 0% utilization is a real meter, not a missing one.
    assert out["meters"]["week_sonnet"]["percent"] == 0


def test_parse_plan_usage_includes_opus_meter_when_present():
    sample = {
        "five_hour": {"utilization": 10.0, "resets_at": "2026-06-11T18:00:00+00:00"},
        "seven_day_opus": {"utilization": 88.4, "resets_at": "2026-06-14T14:00:00+00:00"},
    }
    out = parse_plan_usage(sample)
    assert out["meters"]["week_opus"]["percent"] == 88
    assert out["meters"]["week_opus"]["label"] == "Current week (Opus only)"


def test_parse_plan_usage_includes_scoped_model_meter_when_active():
    """An active per-model weekly sub-limit (Fable) in the `limits` array
    surfaces as week_<slug>; scope.model.display_name names it."""
    sample = {
        "five_hour": {"utilization": 6.0, "resets_at": "2026-07-01T17:10:00+00:00"},
        "limits": [
            {
                "kind": "weekly_scoped",
                "group": "weekly",
                "percent": 31,
                "is_active": True,
                "resets_at": "2026-07-05T14:00:00+00:00",
                "scope": {"model": {"id": "fable-5", "display_name": "Fable"}},
            }
        ],
    }
    out = parse_plan_usage(sample)
    assert out["meters"]["week_fable"]["percent"] == 31
    assert out["meters"]["week_fable"]["label"] == "Current week (Fable only)"


def test_parse_plan_usage_surfaces_scoped_meter_with_usage_but_not_active():
    """is_active means 'currently-binding limit', not 'has usage' — it stays
    False while Fable accumulates below its cap. Any percent > 0 surfaces it."""
    sample = {
        "five_hour": {"utilization": 6.0, "resets_at": "2026-07-01T17:10:00+00:00"},
        "limits": [
            {
                "kind": "weekly_scoped",
                "group": "weekly",
                "percent": 1,
                "is_active": False,
                "resets_at": "2026-07-05T14:00:00+00:00",
                "scope": {"model": {"id": None, "display_name": "Fable"}},
            }
        ],
    }
    out = parse_plan_usage(sample)
    assert out["meters"]["week_fable"]["percent"] == 1


def test_parse_plan_usage_skips_dormant_scoped_model_meter():
    """A scoped limit with is_active=False AND percent 0 (the pre-launch
    dormant state) is NOT surfaced — matches null seven_day_opus/sonnet."""
    sample = {
        "five_hour": {"utilization": 6.0, "resets_at": "2026-07-01T17:10:00+00:00"},
        "limits": [
            {
                "kind": "weekly_scoped",
                "group": "weekly",
                "percent": 0,
                "is_active": False,
                "resets_at": None,
                "scope": {"model": {"id": None, "display_name": "Fable"}},
            }
        ],
    }
    out = parse_plan_usage(sample)
    assert "week_fable" not in out["meters"]


def test_parse_plan_usage_tolerates_bad_resets_at():
    """A malformed resets_at yields resets_at=None, not a parse failure."""
    sample = {"five_hour": {"utilization": 5.0, "resets_at": "soon"}}
    out = parse_plan_usage(sample)
    assert out["available"] is True
    assert out["meters"]["session"]["percent"] == 5
    assert out["meters"]["session"]["resets_at"] is None


def test_keychain_item_is_bare_for_the_default_and_sha_suffixed_otherwise():
    assert route.keychain_item("") == "Claude Code-credentials"
    assert route.keychain_item("/Users/tom/.claude-b") == "Claude Code-credentials-f79ff3dd"


def _home(tmp_path):
    (tmp_path / ".claude").mkdir()
    (tmp_path / ".claude-b").mkdir()
    (tmp_path / ".claude-b" / ".claude.json").write_text("{}")
    (tmp_path / ".claude-stale").mkdir()  # no .claude.json: not a logged-in account
    return tmp_path


def _usage(session_pct, week_pct=10, week_resets=NOW + 86400):
    return {
        "available": True,
        "meters": {
            "session": {"utilization": session_pct, "percent": session_pct, "resets_at": NOW + 3600},
            "week_all": {"utilization": week_pct, "percent": week_pct, "resets_at": week_resets},
        },
    }


def test_accounts_are_the_logged_in_config_dirs(tmp_path):
    home = _home(tmp_path)
    assert route.accounts(home) == {"default": "", "b": str(home / ".claude-b")}


def test_fresh_cache_is_not_refetched_and_failure_keeps_last_usage(tmp_path):
    accts = {"default": ""}
    cache = tmp_path / "cache.json"
    calls = []

    def fetch(config_dir):
        calls.append(config_dir)
        return _usage(5) if len(calls) == 1 else None

    first = route.plan_usage(accts, NOW, cache=cache, fetch=fetch)
    route.plan_usage(accts, NOW + 60, cache=cache, fetch=fetch)
    assert len(calls) == 1
    later = route.plan_usage(accts, NOW + 400, cache=cache, fetch=fetch)
    assert len(calls) == 2
    assert later == first


def test_routes_to_earliest_weekly_reset_unless_an_account_is_named(tmp_path):
    home = _home(tmp_path)
    usage = {"": _usage(5, week_resets=NOW + 5 * 86400), str(home / ".claude-b"): _usage(5, week_resets=NOW + 86400)}
    kw = {"cache": tmp_path / "cache.json", "fetch": usage.get}
    assert route.route([], home, NOW, **kw)["account"] == "b"
    named = route.route(["--account", "default", "--effort", "high"], home, NOW, **kw)
    assert (named["account"], named["config_dir"], named["effort"]) == ("default", "", "high")


def test_a_meter_past_its_reset_reads_as_zero_so_a_stale_wall_does_not_lock_an_account_out(tmp_path):
    walled = _usage(5, week_pct=100, week_resets=NOW + 60)
    cache = tmp_path / "cache.json"
    route.plan_usage({"b": "/b"}, NOW, cache=cache, fetch=lambda _: walled)
    later = route.plan_usage({"b": "/b"}, NOW + 3600, cache=cache, fetch=lambda _: None)  # token expired
    assert later["b"]["meters"]["week_all"]["percent"] == 0


def test_a_failed_fetch_degrades_only_that_account(tmp_path):
    got = route.plan_usage({"default": "", "b": "/b"}, NOW, cache=tmp_path / "c.json", fetch={"": _usage(5)}.get)
    assert list(got) == ["default"]


def test_parse_plan_usage_warns_once_on_live_unknown_meter(caplog):
    import logging

    route._warned_unknown.clear()
    sample = {"five_hour": {"utilization": 10.0}, "seven_day_omelette": {"utilization": 12.0}, "cinder_cove": None}
    with caplog.at_level(logging.WARNING):
        parse_plan_usage(sample)
        parse_plan_usage(sample)
    assert [r.getMessage() for r in caplog.records if "unmapped meter" in r.getMessage()][0].count("omelette") == 1
    assert len([r for r in caplog.records if "unmapped meter" in r.getMessage()]) == 1

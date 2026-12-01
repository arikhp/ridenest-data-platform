import json

import pytest
from ridenest_ingest import scheduler


def test_dispatch_posts_workflow_dispatch_with_inputs():
    calls = []

    def post(url, body, headers):
        calls.append((url, json.loads(body), headers))
        return 204

    assert scheduler.dispatch("owner/repo", "daily.yml", {"env": "preprod+prod"}, "tok", post) == 204
    ((url, body, headers),) = calls
    assert url == "https://api.github.com/repos/owner/repo/actions/workflows/daily.yml/dispatches"
    assert body == {"ref": "main", "inputs": {"env": "preprod+prod"}}
    assert headers["Authorization"] == "Bearer tok"


def test_dispatch_raises_on_github_error():
    with pytest.raises(RuntimeError, match="HTTP 403"):
        scheduler.dispatch("owner/repo", "daily.yml", {}, "tok", lambda *a: 403)


@pytest.mark.parametrize(
    "token,usable",
    [
        (None, False),
        ("", False),
        ("@Microsoft.KeyVault(VaultName=kv;SecretName=github-dispatch-token)", False),
        ("github_pat_x", True),
    ],
)
def test_unresolved_key_vault_reference_is_not_a_token(token, usable):
    assert scheduler.token_usable(token) is usable


def _due(ts, sent):
    from datetime import datetime, timezone

    return [
        (k, p) for k, _, _, p in scheduler.due_dispatches(datetime.fromisoformat(ts).replace(tzinfo=timezone.utc), sent)
    ]


def test_daily_goes_out_once_after_0230_and_health_once_an_hour():
    assert _due("2026-12-02T02:20", {}) == [("health", "2026-12-02T02")]
    assert _due("2026-12-02T02:30", {"health": "2026-12-02T02"}) == [("daily", "2026-12-02")]
    assert _due("2026-12-02T02:40", {"health": "2026-12-02T02", "daily": "2026-12-02"}) == []
    assert _due("2026-12-02T03:10", {"health": "2026-12-02T02", "daily": "2026-12-02"}) == []  # health: from :15
    assert _due("2026-12-02T03:20", {"health": "2026-12-02T02", "daily": "2026-12-02"}) == [("health", "2026-12-02T03")]


def test_a_late_start_still_sends_todays_daily():
    # the app was down at 02:30: the first tick afterwards (here 09:50) still sends today's nightly run
    assert ("daily", "2026-12-02") in _due("2026-12-02T09:50", {"daily": "2026-12-01"})

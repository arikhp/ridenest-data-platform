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

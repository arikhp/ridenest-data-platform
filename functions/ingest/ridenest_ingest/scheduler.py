"""On-time triggers for GitHub Actions workflows.

GitHub's `schedule` trigger is best-effort: in this repo the 02:30 UTC nightly run started 8-10 hours late every day
and the hourly health check ran ~3 times a day (2026-11-27..12-01). Timer functions in the prod ingest app call the
workflow_dispatch API instead; the GitHub crons stay as a backup (daily.yml skips itself if a dispatched run for the
day already exists).

Token: a fine-grained GitHub token with "Actions: Read and write" on this one repository only, stored in the prod Key
Vault as `github-dispatch-token` and passed in through a Key Vault reference (GITHUB_DISPATCH_TOKEN).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import Callable

# (url, body, headers) -> HTTP status
Post = Callable[[str, bytes, dict[str, str]], int]


def urllib_post(url: str, body: bytes, headers: dict[str, str]) -> int:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


def token_usable(token: str | None) -> bool:
    """False when unset, or when App Service could not resolve the Key Vault reference (it then passes the raw
    '@Microsoft.KeyVault(...)' string through)."""
    return bool(token) and not token.startswith("@Microsoft.KeyVault")


def dispatch(
    repo: str, workflow: str, inputs: dict[str, str], token: str, post: Post = urllib_post, ref: str = "main"
) -> int:
    """POST /repos/{repo}/actions/workflows/{workflow}/dispatches. GitHub answers 204 on success."""
    url = f"https://api.github.com/repos/{repo}/actions/workflows/{workflow}/dispatches"
    body = json.dumps({"ref": ref, "inputs": inputs}).encode()
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ridenest-workflow-scheduler",
        "Content-Type": "application/json",
    }
    status = post(url, body, headers)
    if status != 204:
        raise RuntimeError(f"dispatch {workflow} failed: HTTP {status}")
    return status

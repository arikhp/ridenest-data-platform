"""On-time triggers for GitHub Actions workflows.

GitHub's `schedule` trigger is best-effort: in this repo the 02:30 UTC nightly run started 8-10 hours late every day
and the hourly health check ran ~3 times a day (2026-11-27..12-01). The prod ingest app's 10-minute timer calls the
workflow_dispatch API when a job is due (`due_dispatches`), remembering what it sent in the ingest-state container so
each job is sent once. (Separate timer functions were tried first: on Flex Consumption their per-function instance
groups were never scheduled.) The GitHub crons stay as a backup; daily.yml skips itself if today's dispatched run exists.

Token: a fine-grained GitHub token with "Actions: Read and write" on this one repository only, stored in the prod Key
Vault as `github-dispatch-token` and passed in through a Key Vault reference (GITHUB_DISPATCH_TOKEN).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import datetime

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


# (state key, workflow file, inputs, period key of `now`, earliest time in that period)
JOBS = [
    ("daily", "daily.yml", {"env": "preprod+prod"}, lambda t: t.strftime("%Y-%m-%d"), (2, 30)),
    ("health", "streaming-health.yml", {"env": "prod"}, lambda t: t.strftime("%Y-%m-%dT%H"), (None, 15)),
]


def due_dispatches(now: datetime, sent: dict[str, str]) -> list[tuple[str, str, dict[str, str], str]]:
    """Jobs to dispatch at `now` (UTC), given the period keys already sent: daily once per day from 02:30, health once
    per hour from :15. Called every 10 minutes, so each job goes out within 10 minutes of its time."""
    due = []
    for key, workflow, inputs, period, (hour, minute) in JOBS:
        p = period(now)
        reached = (now.hour, now.minute) >= (hour, minute) if hour is not None else now.minute >= minute
        if reached and sent.get(key) != p:
            due.append((key, workflow, inputs, p))
    return due

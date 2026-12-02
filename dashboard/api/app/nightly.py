"""Nightly run history for the Admin screen: the last 14 runs of the `daily` GitHub Actions workflow for this env,
with how long each step took (generate, Data Factory, dbt), so a batch that keeps getting slower shows up before it
misses its window.

The repo is public, so the GitHub API needs no token (60 requests an hour per IP). The run list is cached by the
caller; a finished run's steps never change, so they are kept for good (`steps_cache`).
"""

from __future__ import annotations

import json
import urllib.request
from collections.abc import Callable
from datetime import datetime
from typing import Any

NIGHTS = 14
API = "https://api.github.com"
# daily.yml step names -> short labels (the order is the run's order).
STEPS = (("1/3", "Generate"), ("2/3", "Data Factory"), ("3/3", "dbt"))

Fetch = Callable[[str], Any]


def github_fetch(path: str) -> Any:
    req = urllib.request.Request(
        f"{API}{path}",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "ridenest-dashboard"},
    )
    with urllib.request.urlopen(req, timeout=8) as r:  # noqa: S310 - fixed https host
        return json.load(r)


def _t(v: str | None) -> datetime | None:
    return datetime.fromisoformat(v.replace("Z", "+00:00")) if v else None


def _minutes(a: str | None, b: str | None) -> float | None:
    s, e = _t(a), _t(b)
    return round((e - s).total_seconds() / 60, 1) if s and e else None


def night(job: dict) -> dict:
    """One env's `daily <env>` job -> {started_at, minutes, conclusion, url, steps: [{name, minutes, conclusion}]}."""
    steps = []
    for prefix, label in STEPS:
        st = next((s for s in job.get("steps") or [] if str(s.get("name", "")).startswith(prefix)), None)
        if st:
            steps.append(
                {
                    "name": label,
                    "minutes": _minutes(st.get("started_at"), st.get("completed_at")),
                    "conclusion": st.get("conclusion") or st.get("status"),
                }
            )
    return {
        "started_at": job.get("started_at"),
        "minutes": _minutes(job.get("started_at"), job.get("completed_at")),
        "conclusion": job.get("conclusion") or job.get("status"),
        "url": job.get("html_url"),
        "steps": steps,
    }


def history(repo: str, env: str, fetch: Fetch, steps_cache: dict[int, dict | None]) -> dict:
    """The last 14 runs of daily.yml that ran a `daily <env>` job, oldest first."""
    runs = fetch(f"/repos/{repo}/actions/workflows/daily.yml/runs?per_page=40&branch=main").get("workflow_runs", [])
    nights: list[dict] = []
    for run in runs:
        rid = run["id"]
        if rid in steps_cache:
            n = steps_cache[rid]
        else:
            jobs = fetch(f"/repos/{repo}/actions/runs/{rid}/jobs?per_page=50").get("jobs", [])
            job = next((j for j in jobs if j.get("name") == f"daily {env}"), None)
            n = night(job) if job else None
            if run.get("status") == "completed":
                steps_cache[rid] = n
        if n and n["conclusion"] != "skipped":
            nights.append({**n, "event": run.get("event")})
        if len(nights) >= NIGHTS:
            break
    nights.reverse()
    done = [n["minutes"] for n in nights if n["conclusion"] == "success" and n["minutes"] is not None]
    return {
        "nights": nights,
        "typical_minutes": sorted(done)[len(done) // 2] if done else None,
        "failed": sum(1 for n in nights if n["conclusion"] == "failure"),
    }

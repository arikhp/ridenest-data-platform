"""Spend so far, for the load-session summary (and anyone who wants a quick look).

Snowflake (TERRAFORM_SVC key; ACCOUNTADMIN-level views):
  * resource monitors: credits used vs quota this month, near real time (warehouses only)
  * ACCOUNT_USAGE.METERING_HISTORY month to date by service (lags up to ~3 h; includes Snowpipe Streaming,
    serverless tasks and Dynamic Table refreshes)
Azure: month-to-date actual cost of rg-ridenest-ilc (Cost Management; lags ~8-24 h), via the logged-in az CLI.

Env: SNOWFLAKE_ACCOUNT (<org>-<account>), SNOWFLAKE_PRIVATE_KEY (PEM). Prints Markdown.
"""

from __future__ import annotations

import json
import os
import subprocess
from datetime import date

import snowflake.connector
from cryptography.hazmat.primitives import serialization


def snowflake_rows(cur, sql: str) -> list[dict]:
    cur.execute(sql)
    cols = [c[0].lower() for c in cur.description]
    return [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]


def azure_mtd() -> str:
    sub = subprocess.check_output(["az", "account", "show", "--query", "id", "-o", "tsv"], text=True).strip()
    body = json.dumps(
        {
            "type": "ActualCost",
            "timeframe": "MonthToDate",
            "dataset": {"granularity": "None", "aggregation": {"c": {"name": "PreTaxCost", "function": "Sum"}}},
        }
    )
    url = (
        f"https://management.azure.com/subscriptions/{sub}/resourceGroups/rg-ridenest-ilc"
        "/providers/Microsoft.CostManagement/query?api-version=2023-11-01"
    )
    out = json.loads(
        subprocess.check_output(["az", "rest", "--method", "post", "--url", url, "--body", body], text=True)
    )
    rows = out["properties"]["rows"]
    return f"${rows[0][0]:.2f} {rows[0][1]}" if rows else "$0.00"


def main() -> None:
    key = serialization.load_pem_private_key(os.environ["SNOWFLAKE_PRIVATE_KEY"].encode(), None)
    cur = snowflake.connector.connect(
        account=os.environ["SNOWFLAKE_ACCOUNT"], user="TERRAFORM_SVC", private_key=key, warehouse="COMPUTE_WH"
    ).cursor()
    print(f"### Spend so far ({date.today():%B %Y})")
    print("| Snowflake resource monitor | used / quota (credits) |\n|---|---|")
    for m in snowflake_rows(cur, "show resource monitors like 'RM_RIDENEST_%'"):
        print(f"| {m['name']} | {float(m['used_credits']):.2f} / {float(m['credit_quota']):.0f} |")
    rows = snowflake_rows(
        cur,
        """
        select service_type, round(sum(credits_used), 2) as credits
        from snowflake.account_usage.metering_history
        where start_time >= date_trunc('month', current_date()) group by 1 order by 2 desc""",
    )
    total = sum(float(r["credits"]) for r in rows)
    print(
        f"\n**Snowflake month to date: {total:.2f} credits** (ACCOUNT_USAGE, lags up to ~3 h): "
        + ", ".join(f"{r['service_type'].lower()} {float(r['credits']):.2f}" for r in rows)
    )
    try:
        print(f"\n**Azure month to date (rg-ridenest-ilc): {azure_mtd()}** (Cost Management, lags ~8-24 h)")
    except Exception as exc:  # cost data is best-effort; never fail the session over it
        print(f"\nAzure month to date: unavailable ({type(exc).__name__})")


if __name__ == "__main__":
    main()

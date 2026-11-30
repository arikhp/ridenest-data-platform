"""Force-reload re-pulled API files into BRONZE after a backfill.

A backfill rewrites bronze/raw/api_<source>/... under the same file names. Snowpipe keeps load metadata per file and
does not reliably load a rewritten file again (seen 2026-11-30: 0 of 144 and 7 of 144 rewritten files reloaded), so
corrected data could stay invisible. This runs the pipe's own COPY statement with FORCE = TRUE, restricted to the
exact files of the backfilled windows. BRONZE then holds the old and the new copy of each record; SILVER keeps the
most recently loaded one (qualify ... order by bronze_loaded_at desc), so the next dbt build serves the new data.

  python functions/ops/force_reload.py --env prod --from 2026-11-29T15:00 --to 2026-11-30T15:00 \
      --sources vehicle_telemetry,weather

Auth: SVC_RIDENEST_<ENV>_LOADER key pair (env SNOWFLAKE_LOADER_PRIVATE_KEY, PEM) and SNOWFLAKE_ACCOUNT.
"""

from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime, timedelta, timezone

SOURCES = ("vehicle_telemetry", "weather")
WINDOW = timedelta(minutes=10)
FILES_PER_COPY = 144  # one day of 10-minute windows per statement keeps the PATTERN short


def parse_ts(value: str) -> datetime:
    ts = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def window_files(source: str, start: datetime, end: datetime) -> list[str]:
    """Lake file names (relative to raw/api_<source>/) of every 10-minute window in [start, end).
    Same naming as functions/ingest/ridenest_ingest/core.py:blob_path."""
    start = start.astimezone(timezone.utc)
    start -= timedelta(minutes=start.minute % 10, seconds=start.second, microseconds=start.microsecond)
    out, w = [], start
    while w < end:
        out.append(f"{w:%Y/%m/%d/%H}/{source}_{w:%Y%m%dT%H%M}.json")
        w += WINDOW
    return out


def copy_statements(env: str, source: str, files: list[str]) -> list[str]:
    e = env.upper()
    table = f'"RIDENEST_{e}"."BRONZE"."RAW_API_{source.upper()}"'
    stage = f'@"RIDENEST_{e}"."BRONZE"."ADLS_STAGE"/raw/api_{source}/'
    stmts = []
    for i in range(0, len(files), FILES_PER_COPY):
        names = "|".join(re.escape(f.rsplit("/", 1)[1].removesuffix(".json")) for f in files[i : i + FILES_PER_COPY])
        stmts.append(
            f"COPY INTO {table} (RECORD, _SOURCE_FILE, _FILE_ROW, _FILE_LAST_MODIFIED) "
            f"FROM (SELECT $1, METADATA$FILENAME, METADATA$FILE_ROW_NUMBER, METADATA$FILE_LAST_MODIFIED FROM {stage}) "
            f"FILE_FORMAT = (TYPE = JSON) PATTERN = '.*/({names})[.]json' FORCE = TRUE"
        )
    return stmts


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--env", required=True, choices=["dev", "preprod", "prod"])
    p.add_argument("--from", dest="start", required=True)
    p.add_argument("--to", dest="end", required=True)
    p.add_argument("--sources", default=",".join(SOURCES))
    args = p.parse_args()
    start, end = parse_ts(args.start), parse_ts(args.end)
    sources = [s for s in args.sources.replace(" ", "").split(",") if s]
    unknown = set(sources) - set(SOURCES)
    if unknown or end <= start:
        print(f"::error::bad arguments: unknown sources {sorted(unknown)} or empty range", file=sys.stderr)
        return 2

    from check_bronze_load import connect  # needs snowflake-connector; imported late so tests run without it

    cur = connect(args.env).cursor()
    for source in sources:
        files = window_files(source, start, end)
        loaded = rows = 0
        for stmt in copy_statements(args.env, source, files):
            for r in cur.execute(stmt).fetchall():
                # COPY result: file, status, rows_parsed, rows_loaded, ...; "Copy executed with 0 files processed."
                if len(r) > 3 and str(r[1]).startswith("LOADED"):
                    loaded += 1
                    rows += int(r[3] or 0)
        print(f"- {source}: force-reloaded {loaded} of {len(files)} window files ({rows} rows) into BRONZE")
    return 0


if __name__ == "__main__":
    sys.exit(main())

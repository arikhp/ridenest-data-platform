import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ops"))
import force_reload as fr  # noqa: E402
from ridenest_ingest.core import blob_path  # noqa: E402


def test_window_files_match_ingest_naming():
    start = datetime(2026, 11, 29, 23, 47, tzinfo=timezone.utc)  # floors to 23:40
    end = datetime(2026, 11, 30, 0, 10, tzinfo=timezone.utc)
    files = fr.window_files("weather", start, end)
    windows = [
        datetime(2026, 11, 29, 23, 40, tzinfo=timezone.utc),
        datetime(2026, 11, 29, 23, 50, tzinfo=timezone.utc),
        datetime(2026, 11, 30, 0, 0, tzinfo=timezone.utc),
    ]
    assert files == [blob_path("weather", w).removeprefix("raw/api_weather/") for w in windows]


def test_copy_statements_chunk_and_match_only_listed_files():
    start = datetime(2026, 11, 29, 0, 0, tzinfo=timezone.utc)
    files = fr.window_files("vehicle_telemetry", start, datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc))
    stmts = fr.copy_statements("prod", "vehicle_telemetry", files)
    assert len(files) == 216 and len(stmts) == 2
    assert all("FORCE = TRUE" in s and '"RIDENEST_PROD"."BRONZE"."RAW_API_VEHICLE_TELEMETRY"' in s for s in stmts)
    pattern = re.search(r"PATTERN = '([^']+)'", stmts[0]).group(1)
    assert re.fullmatch(pattern, "raw/api_vehicle_telemetry/" + files[0])
    assert re.fullmatch(pattern, "raw/api_vehicle_telemetry/" + files[143])
    assert not re.fullmatch(pattern, "raw/api_vehicle_telemetry/" + files[144])

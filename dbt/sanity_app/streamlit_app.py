"""RideNest Sanity: is the data *correct*? (Streamlit in Snowflake, one app per env, deployed by the dbt workflow.)

Reads the SANITY views dbt builds (dbt/models/sanity). Four sections:
  1. Preprod = prod  - fingerprints (row counts + checksums) of the batch tables in this env and its twin
  2. Reconciliation  - numbers that must agree from layer to layer
  3. Data quality    - rows breaking a rule
  4. Business        - the latest day per city against the same weekday a week before
Runs on its own X-Small warehouse behind its own credit monitor; results are cached for 10 minutes.
"""

import pandas as pd
import streamlit as st
from snowflake.snowpark.context import get_active_session

st.set_page_config(page_title="RideNest Sanity", page_icon="🩺", layout="wide")
session = get_active_session()

DB = session.get_current_database().strip('"')
ENV = DB[len("RIDENEST_") :].lower() if DB.startswith("RIDENEST_") else DB.lower()
TWIN = {"preprod": "prod", "prod": "preprod"}.get(ENV)
ICON = {"pass": "✅", "warn": "🟠", "fail": "❌"}
WORD = {"pass": "Pass", "warn": "Check", "fail": "Fail"}


@st.cache_data(ttl=600, show_spinner=False)
def q(sql):
    df = session.sql(sql).to_pandas()
    df.columns = [c.lower() for c in df.columns]
    return df


def verdict(statuses):
    return "fail" if "fail" in statuses else "warn" if "warn" in statuses else "pass"


def status_col(df):
    df = df.copy()
    df.insert(0, "", df["status"].map(ICON))
    df["status"] = df["status"].map(WORD)
    return df


# ---------------- Header
left, right = st.columns([4, 1])
with left:
    st.title("🩺 RideNest Sanity")
    st.caption(
        f"**{ENV}** · Is the data correct? Every check compares numbers that must agree or rows that must not exist."
    )
with right:
    st.write("")
    if st.button("🔄 Run the checks again", use_container_width=True):
        st.cache_data.clear()
        st.rerun()

with st.spinner("Running the checks…"):
    rec = q("select * from SANITY.SANITY_RECONCILIATION order by ord")
    qual = q("select * from SANITY.SANITY_QUALITY order by ord")
    biz = q("select * from SANITY.SANITY_BUSINESS order by city_code")
    mine = q("select * from SANITY.SANITY_FINGERPRINT order by layer, table_name")
    twin, twin_error = None, None
    if TWIN:
        try:
            twin = q(f"select * from RIDENEST_{TWIN.upper()}.SANITY.SANITY_FINGERPRINT")
        except Exception as exc:  # noqa: BLE001 - shown on the page
            twin_error = str(exc).splitlines()[0][:200]

# ---------------- Parity (computed here so it counts in the overall verdict)
parity = None
if twin is not None:
    parity = mine.merge(twin, on=["layer", "table_name"], how="outer", suffixes=("", "_twin"))
    parity["status"] = [
        "pass" if (r.row_count == r.row_count_twin and r.checksum == r.checksum_twin) else "fail"
        for r in parity.itertuples()
    ]

sections = {
    "Preprod = prod": verdict(list(parity["status"])) if parity is not None else ("fail" if twin_error else "pass"),
    "Reconciliation": verdict(list(rec["status"])),
    "Data quality": verdict(list(qual["status"])),
    "Business": verdict(list(biz["status"])),
}
if not TWIN:
    sections.pop("Preprod = prod")
overall = verdict(list(sections.values()))
msg = {
    "pass": "All checks pass.",
    "warn": "Nothing is broken, but something is worth a look.",
    "fail": "Something does not add up. Start with the first red section.",
}[overall]
{"pass": st.success, "warn": st.warning, "fail": st.error}[overall](f"{ICON[overall]} **Bottom line:** {msg}")

cols = st.columns(len(sections))
for col, (name, s) in zip(cols, sections.items()):
    col.metric(name, f"{ICON[s]} {WORD[s]}")

# ---------------- 1. Preprod = prod
if TWIN:
    st.subheader(f"1 · {ENV} = {TWIN}")
    st.caption(
        "Preprod and prod load the same data, so the batch tables must hold the same rows. Each table is compared by "
        "row count and a checksum of every row. Live API tables are left out: the two envs poll seconds apart."
    )
    if twin_error:
        st.error(f"Could not read {TWIN}'s fingerprint: {twin_error}")
    else:
        show = parity[["status", "layer", "table_name", "row_count", "row_count_twin", "newest", "newest_twin"]].rename(
            columns={
                "table_name": "table",
                "row_count": f"rows in {ENV}",
                "row_count_twin": f"rows in {TWIN}",
                "newest": f"newest in {ENV}",
                "newest_twin": f"newest in {TWIN}",
            }
        )
        st.dataframe(status_col(show), hide_index=True, use_container_width=True)
        bad = parity[parity["status"] == "fail"]
        if len(bad):
            same_count = bad[bad["row_count"] == bad["row_count_twin"]]["table_name"].tolist()
            st.warning(
                f"{len(bad)} table(s) differ. "
                + (f"{', '.join(same_count)}: same number of rows but different values. " if same_count else "")
                + "Usually one env missed or repeated a nightly run: compare the Nightly runs tab of the dashboard."
            )
else:
    st.info("Dev has no twin: only preprod and prod must hold identical data.")

# ---------------- 2. Reconciliation
st.subheader(f"{'2' if TWIN else '1'} · Reconciliation, layer to layer")
st.caption(
    "Each row is a pair of numbers that must be equal. A difference means rows were lost or doubled between layers."
)
r = rec[["status", "check_name", "step", "left_value", "right_value", "difference", "explanation"]].rename(
    columns={"check_name": "check", "left_value": "from", "right_value": "to"}
)
st.dataframe(status_col(r), hide_index=True, use_container_width=True)

# ---------------- 3. Data quality
st.subheader(f"{'3' if TWIN else '2'} · Data quality")
st.caption(
    "Rows that break a rule. A few are tolerated where the business allows it (for example billing lagging a day)."
)
qq = qual[["status", "check_name", "area", "failing_rows", "total_rows", "failing_share", "explanation"]].rename(
    columns={"check_name": "check", "failing_rows": "rows breaking it", "total_rows": "rows checked"}
)
qq["failing_share"] = (qq["failing_share"].astype(float) * 100).round(2).astype(str) + " %"
st.dataframe(status_col(qq).rename(columns={"failing_share": "share"}), hide_index=True, use_container_width=True)

# ---------------- 4. Business
st.subheader(f"{'4' if TWIN else '3'} · Business sanity")
if len(biz):
    d = pd.to_datetime(biz["date_day"].iloc[0]).strftime("%a %d %b")
    st.caption(
        f"{d} per city, against that city's own last 28 days. Swings of ±50% are normal (rainy days lose about 45% of "
        "rides, weekends gain 20%), so a day is flagged only outside the range the city has shown: just outside "
        "is worth a look, far outside or no trips at all is a fail."
    )
    chart = biz[["city_code", "trips_min", "trips_usual", "trips_max", "trips"]].rename(
        columns={
            "trips_min": "Quietest day",
            "trips_usual": "Usual day",
            "trips_max": "Busiest day",
            "trips": "Latest day",
        }
    )
    st.bar_chart(chart.set_index("city_code").astype(float), height=260)
    b = biz[
        [
            "status",
            "city_code",
            "trips",
            "trips_usual",
            "trips_min",
            "trips_max",
            "collected_eur",
            "collected_eur_usual",
        ]
    ].rename(
        columns={
            "city_code": "city",
            "trips_usual": "usual trips",
            "trips_min": "quietest",
            "trips_max": "busiest",
            "collected_eur": "collected €",
            "collected_eur_usual": "usual €",
        }
    )
    st.dataframe(status_col(b), hide_index=True, use_container_width=True)
else:
    st.info("No revenue days yet.")

st.caption(
    "Checks are dbt views in the SANITY schema (dbt/models/sanity). Results are cached for 10 minutes; the button runs them again."
)

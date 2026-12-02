"""Deploy the Sanity app to the env's SANITY schema (run by the dbt workflow after a successful build).

Uses the dbt service user (TRANSFORMER owns the SANITY schema, so it owns the stage and the app too):
  SNOWFLAKE_ACCOUNT, SNOWFLAKE_DBT_PRIVATE_KEY, DBT_TARGET (dev | preprod | prod)
The app queries on WH_<ENV>_SANITY, its own X-Small warehouse behind its own credit monitor (Terraform).
"""

import os
import pathlib
import time

import snowflake.connector
from cryptography.hazmat.primitives import serialization

HERE = pathlib.Path(__file__).parent
E = os.environ["DBT_TARGET"].upper()
DB, STAGE, APP = f"RIDENEST_{E}", f"RIDENEST_{E}.SANITY.APP_STAGE", f"RIDENEST_{E}.SANITY.SANITY_APP"

key = serialization.load_pem_private_key(os.environ["SNOWFLAKE_DBT_PRIVATE_KEY"].encode(), None)
conn = snowflake.connector.connect(
    account=os.environ["SNOWFLAKE_ACCOUNT"],
    user=f"SVC_RIDENEST_{E}_DBT",
    private_key=key,
    role=f"{E}_TRANSFORMER",
    warehouse=f"WH_{E}_TRANSFORM",
    database=DB,
)
cur = conn.cursor()

# On the first rollout Terraform creates the warehouse in parallel with this job: wait for it (up to 15 min).
for _ in range(30):
    if cur.execute(f"show warehouses like 'WH_{E}_SANITY'").fetchall():
        break
    print(f"waiting for WH_{E}_SANITY (Terraform)...")
    time.sleep(30)
else:
    raise SystemExit(f"WH_{E}_SANITY does not exist (or {E}_TRANSFORMER has no USAGE on it): run infra first")

for sql in [
    f"create stage if not exists {STAGE} directory = (enable = true) comment = 'Sanity app source (deployed by CI)'",
    f"put 'file://{HERE / 'streamlit_app.py'}' @{STAGE} overwrite = true auto_compress = false",
    f"put 'file://{HERE / 'environment.yml'}' @{STAGE} overwrite = true auto_compress = false",
    f"""create or replace streamlit {APP}
          from @{STAGE}
          main_file = 'streamlit_app.py'
          query_warehouse = WH_{E}_SANITY
          title = 'RideNest Sanity ({E.lower()})'
          comment = 'Is the data correct? Checks from the SANITY views (dbt/models/sanity)'""",
    f"alter streamlit {APP} add live version from last",
]:
    try:
        cur.execute(sql)
    except snowflake.connector.errors.ProgrammingError as exc:
        # Some accounts need a live version before the app opens, others refuse the command: either is fine.
        if sql.startswith("alter streamlit"):
            print(f"(no live version step: {str(exc).splitlines()[0]})")
            continue
        raise
print(f"Deployed {APP} (warehouse WH_{E}_SANITY)")
conn.close()

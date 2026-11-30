# RideNest Mobility — data platform

Mock data platform for a fictional e-scooter rental company (Tel Aviv, Berlin, Lisbon).
Azure + Snowflake + Data Factory + dbt, provisioned with Terraform, delivered with GitHub Actions,
in three environments: **dev → preprod → prod**. Data is organised as **BRONZE / SILVER / GOLD**.

Architecture diagram: see [docs/architecture.md](docs/architecture.md).

## Layout
| Path | What |
|---|---|
| `infra/bootstrap` | One-time: resource group `rg-ridenest-ilc`, Terraform state storage, GitHub deploy identities (local state) |
| `infra/modules/azure_env` | Per-env Azure: ADLS Gen2 (`landing`, `bronze`), Data Factory, Key Vault, Azure SQL (billing), Log Analytics |
| `infra/modules/snowflake_env` | Per-env Snowflake: `RIDENEST_<ENV>` + layer schemas, warehouses, roles, service users, Azure storage integration, stage, tags, resource monitor |
| `infra/envs/<env>` | Azure root for that env (state key `<env>.tfstate`) |
| `infra/envs/<env>/snowflake` | Snowflake root for that env (state key `<env>-snowflake.tfstate`); also generates the loader/dbt key pairs into Key Vault |
| `infra/envs/<env>/pipelines` | Data Factory linked services, datasets, pipelines, trigger (state key `<env>-pipelines.tfstate`) |
| `infra/modules/adf_pipelines` | `PL_INGEST_DAILY` (one day) and `PL_BACKFILL` (all history in one run) |
| `infra/account/snowflake` | Account-level Snowflake: credit cap on the trial's `COMPUTE_WH` |
| `sql/00_snowflake_bootstrap.sql` | One-off: creates `TERRAFORM_SVC` (run with **Run All**) |
| `sql/bronze/` | BRONZE load SQL executed by ADF: daily partition replace, and full reload |
| `generator/` | Python mock-data generator (`dev` and `full` profiles) |
| `dbt/` | dbt project: SILVER + GOLD models and tests |
| `functions/mock_api` | "ScootTrack" mock IoT vendor API (Azure Function): vehicle telemetry with API key, paging, 429s |
| `functions/ingest` | 10-minute API pull (Azure Function): ScootTrack + Open-Meteo weather → `bronze/raw/api_*` |
| `infra/modules/azure_env/api_ingest.tf`, `infra/modules/snowflake_env/streaming.tf` | Function Apps, Event Grid → queue; notification integration, BRONZE `RAW_API_*` tables, Snowpipes |
| `dashboard/` | Executive dashboard: FastAPI (`api/`) + React (`web/`) in one container on Azure Container Apps |
| `infra/shared/dashboard` | The ONE Container Apps environment (France Central, classic mode) shared by the dashboard apps of all stages (state key `shared-dashboard.tfstate`) |
| `infra/modules/dashboard`, `infra/envs/<env>/dashboard` | Per stage: Container App, its identity, Entra sign-in (state key `<env>-dashboard.tfstate`) |

## Conventions
- **All Azure resources live in one resource group, `rg-ridenest-ilc` (Israel Central).** Environments are
  separated by resource name (`adf-ridenest-dev-…`), the `env` tag, and separate Terraform state.
- Snowflake account `QKVPWRB-GB28666` runs on **AWS eu-central-2 (Zurich)** and reads the Azure lake cross-cloud through a storage integration.
- No secrets in the repo: Azure uses Entra ID / managed identities, Snowflake uses key-pair auth,
  generated secrets live in each env's Key Vault.

## Data flow
```
generator ─► Azure SQL billing.* ─┐
          └► ADLS landing/        ├─ ADF PL_INGEST_DAILY (runDate) ─► ADLS bronze/raw/<source>/yyyy/MM/dd/
                                  └─ ADF PL_BACKFILL (all dates)  ─► ADLS bronze/raw/<source>/…  (+ initial_load/)
                                                                          │ Script activity as <ENV>_LOADER
                                                                          ▼
                                             Snowflake RIDENEST_<ENV>.BRONZE.RAW_*  (RECORD VARIANT + file lineage)
```
- **Daily** replaces that day's partition (DELETE by `_SOURCE_FILE`, then `COPY … FORCE`), so re-runs never double-load.
- **Backfill** clears `raw/billing_payments/`, exports the whole payments table once, then TRUNCATE + COPY of every source.
- **Full history reload** through CI: *Actions → history-reload* (env; dev → preprod → prod, prod needs approval)
  regenerates every day, runs `PL_BACKFILL` and `dbt build`. Use it after a generator change that alters history.
- **Geography:** the 15 zones sit at their real neighbourhood centres (`ZONE_CENTRES` in the generator; coastal and
  riverside zones >= 1 km inland), trip GPS points scatter +-0.6 km around them, and the mock API's vehicles roam
  <= ~1 km from their home zone.

| Env | Data | Volume |
|---|---|---|
| dev | `--profile dev`: 7 days | ~23k events, ~11.5k payments |
| preprod / prod | `--profile full`: 365 days to 2026-11-25 | ~4.3M events, ~2.1M payments, ~585k fleet snapshot rows |

```bash
cd generator && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python ridenest_gen.py --env prod --profile full --end 2026-11-25
az datafactory pipeline create-run -g rg-ridenest-ilc --factory-name adf-ridenest-prod-<suffix> -n PL_BACKFILL
```

## External APIs every 10 minutes (`functions/`)
```
ScootTrack mock API (func-ridenest-mockapi-<env>) ─┐  X-Api-Key, pages, 429s, late + duplicate readings
Open-Meteo (real, keyless) ────────────────────────┤
                                                   ▼
  func-ridenest-ingest-<env>  timer 0 */10 * * * *  (+ GET /api/backfill)   cursor in strnfn<env><sfx>/ingest-state
        │ NDJSON, one file per source per 10-min window
        ▼
  ADLS bronze/raw/api_<source>/yyyy/MM/dd/HH/<source>_<yyyymmddTHHMM>.json
        │ Event Grid BlobCreated ─► lake queue `snowpipe-events`
        ▼
  NI_RIDENEST_<ENV>_LAKE_EVENTS ─► Snowpipe BRONZE.PIPE_API_<SOURCE> ─► BRONZE.RAW_API_<SOURCE>   (~1 min after the file)
        ▼ dbt (nightly)
  SILVER vehicle_telemetry, weather_observations ─► GOLD fct_vehicle_telemetry_hourly, fct_city_weather_hourly, mart_city_weather_daily
```
| Source | What | Volume |
|---|---|---|
| `vehicle_telemetry` | Battery, GPS, status, speed, odometer, firmware for the same vehicles as the fleet data (`V00001`…) | ~1k readings / 10 min (prod), ~300 (dev) |
| `weather` | Temperature, precipitation, wind, WMO code for TLV / BER / LIS | 3 rows / 10 min |

- **Why Functions + Snowpipe:** an ADF copy every 10 min would cost ~$70/month/env (1-min minimum × 4 DIU per run) and a
  warehouse woken every 10 min ~70 credits/month/env. Flex Consumption stays in the free grant; Snowpipe is serverless.
- **Idempotent:** file names are a function of (source, window). Snowpipe never loads a file name twice and SILVER dedupes
  (`reading_id`; `city_code, observed_at_utc`), so re-runs and backfills are safe. The cursor moves only after a file is written;
  a gap catches up 12 windows per run.
- **Per env:** prod + preprod pull every 10 min. **dev has no timer** (`ingest_schedule_enabled = false`); fill it with
  *Actions → api-backfill* (env, from, to; max 7 days per run). The mock API serves the dev fleet (600 vehicles) in dev and the full fleet elsewhere.
- **Health:** `streaming-health.yml` runs hourly on prod (pipe status + `dbt source freshness`, error after 2h) and opens/closes a
  GitHub issue labelled `api-ingest-failure`. Optional Azure Monitor e-mail alert in prod (`ALERT_EMAIL` secret).

**One-time Snowpipe setup per env** (Snowflake's queue app is a different Entra app than its storage app):
1. After infra has applied the env: `DESC NOTIFICATION INTEGRATION NI_RIDENEST_<ENV>_LAKE_EVENTS;` → open `AZURE_CONSENT_URL` as a tenant admin.
2. Find the new service principal's object ID (Entra → Enterprise applications → the `AZURE_MULTI_TENANT_APP_NAME` app).
3. Set GitHub secret `SNOWFLAKE_QUEUE_SP_OBJECT_ID` (and `snowflake_queue_sp_object_id` in the env's git-ignored
   `snowflake/local.auto.tfvars`) and re-run *infra*: it grants Storage Queue Data Contributor on the queue, waits 90 s, creates the pipes.
   Until then the Function still lands files and `functions.yml` skips the Snowpipe check.
4. Files written before the pipes existed: `ALTER PIPE BRONZE.PIPE_API_<SOURCE> REFRESH;` (loads files from the last 7 days).

## Cost guardrails
- Azure budget `budget-ridenest-monthly` ($25/month on `rg-ridenest-ilc`): emails the Owner role at 60% and 100% actual, and 100% forecast.
- Azure SQL serverless pauses after 15 idle minutes.
- Snowflake resource monitors: 5 / 5 / 10 credits per month (dev / preprod / prod) + 5 on `COMPUTE_WH`.
- The ADF schedule trigger stays **off**: the nightly chain is orchestrated by GitHub Actions (`daily.yml`), see below.

## SILVER (dbt)
dbt-core 1.12 + dbt-snowflake, connecting as `SVC_RIDENEST_<ENV>_DBT` / role `<ENV>_TRANSFORMER` (key pair from Key Vault).

| Model | What it does |
|---|---|
| `trip_events` | Incremental (merge on `event_id`). Dedups ~1% duplicate deliveries, local time → UTC, (0,0) GPS → NULL |
| `trips` | Pairs start/end events; duration, nearest start/end zone, fare in EUR; flags bad trips (`dq_issue`, `is_valid`) instead of dropping them |
| `trips_rejected` | View of the quarantined trips and why |
| `payments` | Typed, latest version per payment, `amount_eur` |
| `riders`, `vehicles` | Current state from the latest snapshot; rider PII columns tagged `PII = high` |
| `vehicle_status_daily`, `maintenance_tickets` | Typed; tickets with a future close time count as open |
| `zones`, `cities`, `promo_codes`, seed `fx_rates_to_eur` | Reference data |

57 tests (keys, accepted values, relationships, consistency of valid trips, rejected-trip budget < 2%).
Every object gets `LAYER = silver`; columns with `config.meta.pii` get the `PII` tag (catalog).

```bash
cd dbt && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/dbt deps
source ./env.sh dev          # loads the dbt key from Key Vault into memory
.venv/bin/dbt build          # SILVER on dev; full year on preprod builds in ~35 s on an XS warehouse
```

## GOLD (dbt)
Star schema + business marts, read by BI through the `<ENV>_READER` role. No personal data in GOLD.

| Kind | Model | Grain |
|---|---|---|
| Dimensions | `dim_date`, `dim_city`, `dim_zone`, `dim_vehicle`, `dim_rider` (status active/lapsed/churned, lifetime stats) | one row per member |
| Facts | `fct_trips` (valid trips + payment outcome), `fct_vehicle_day` (status, trips, utilisation) | trip / vehicle-day |
| Marts *(contracts enforced)* | `mart_revenue_daily` (finance), `mart_zone_daily` (finance), `mart_fleet_utilization_daily` (fleet), `mart_rider_retention_monthly` (riders), `mart_maintenance_monthly` (fleet) | city-day / zone-day / cohort-month / city-month-issue |

Reconciliation tests guarantee GOLD = SILVER for trips, fare and collected revenue, and fleet trips = trip fact.
Preprod (1 year, 2.1M valid trips): full SILVER + GOLD build with 106 tests in ~40 s on an XS warehouse.

## CI/CD (GitHub Actions)
Repo: https://github.com/arikhp/ridenest-data-platform — `main` is protected (PR required; checks `fmt + validate` and `plan-dev / plan dev` must pass).

| Event | What runs |
|---|---|
| Pull request | `terraform fmt`/`validate` on every root, `plan` for dev (Azure, Snowflake, pipelines), plan summary commented on the PR |
| Merge to `main` (infra/sql changes) | apply **dev** → apply **preprod** → apply **prod** after manual approval (GitHub Environment `prod`) |
| Pull request (dbt workflow) | full `dbt build` (models + tests) in `PR_<n>_SILVER` / `PR_<n>_GOLD` on dev data; results commented on the PR |
| PR closed / merged | `PR_<n>_*` schemas dropped (guarded: only `PR_<number>` prefixes, only in dev) |
| Merge to `main` (dbt changes) | `dbt build` **dev** → **preprod** → **prod** after manual approval |
| Pull request (functions workflow) | `ruff`, `pytest` (mock API + ingestion), fleet-roster export |
| Merge to `main` (functions/generator changes) | deploy both Function Apps + smoke test (mock API → backfill one window → file in bronze → Snowpipe rows) **dev** → **preprod** → **prod** after approval |
| Pull request (dashboard workflow) | `ruff` + `pytest` (API), typecheck + `vitest` + build (React), `docker build` |
| Merge to `main` (dashboard changes) | one image → `ghcr.io/arikhp/ridenest-dashboard:<sha>` → deploy + smoke test (health, Snowflake, freshness, sign-in enforced; rollback on failure) **dev** → **preprod** → **prod** after approval; preprod/prod only when listed in `DASHBOARD_ENVS` |

**Locks:** deploys lock per environment, not per run (`infra-apply-<env>`, `dbt-deploy-<env>`, `functions-deploy-<env>`,
`dashboard-deploy-<env>`). A run waiting for prod approval only holds the prod lock, so later merges still reach dev and
preprod. If several runs queue for prod, only the newest waits; older pending ones are cancelled by GitHub. The shared
dashboard Container Apps environment (`infra/shared/dashboard`) is applied only by the first env in `DASHBOARD_ENVS`.
| Manual | `api-backfill.yml` (re-pull a range, any env), `history-reload.yml` (regenerate all batch history of one env), `streaming-health.yml` (hourly on prod) |

dbt jobs read the env's dbt key from **that env's** Key Vault via OIDC, so no Snowflake dbt key is stored in GitHub
and a dev run cannot read the prod key. Each run keeps `manifest.json` / `run_results.json` as artifacts (30 days).

- Azure login: GitHub OIDC → `id-ridenest-deploy-<env>` managed identity (federated subject
  `repo:arikhp@<owner_id>/ridenest-data-platform@<repo_id>:environment:<env>`). No Azure secret stored.
- Snowflake login: `TERRAFORM_SVC` key pair (`SNOWFLAKE_PRIVATE_KEY` secret).
- Subscription/tenant/object IDs are GitHub **secrets** (masked in public logs) and git-ignored
  `local.auto.tfvars` files locally; committed `terraform.tfvars` hold only non-identifying settings.

## Nightly run (`daily.yml`)
Every day at **02:30 UTC** GitHub Actions runs, for prod and for *yesterday*:

1. **Generator** — writes the day's trip events and fleet files to `landing/`, the day's payments (and new riders) to Azure SQL.
   The world is anchored to a fixed history window, so re-running a day reproduces it exactly; ~70 new riders sign up per day.
2. **Data Factory** `PL_INGEST_DAILY` (runDate = that day) — landing/SQL → `bronze/raw/…/yyyy/MM/dd` → Snowflake BRONZE; the job waits for it.
3. **dbt** — `source freshness` (warning if BRONZE is stale) and `dbt build` (SILVER + GOLD + 106 checks).

Manual run: *Actions → daily → Run workflow*, choose env and date (useful to catch up a missed day).

**Alerts.** A failed run opens a GitHub issue **"Nightly run failing: &lt;env&gt;"** (label `nightly-failure`) with the date, the
failed step and the log link; GitHub emails the repo owner. While that issue is open, further failures add a comment instead of
a new issue. The next successful run in that env closes it with a "Recovered" comment. The `alert` job needs no secrets or Azure access.

Prod nightly runs use the GitHub Environment **`prod-ops`**: no approval, `main` branch only, prod identity — a decision by the
project owner so the nightly job does not wait for a click. Code deployments to prod (`infra.yml`, `dbt.yml`) still need approval.

## Data catalog (GitHub Pages)
**https://arikhp.github.io/ridenest-data-platform/** is the dbt catalog for **prod**: the lineage graph from BRONZE sources to GOLD
marts, every model and column with its description, tests, catalog tags (layer / domain / PII), and table row counts.
It is regenerated after each successful nightly prod run (`dbt docs generate --static` → one self-contained HTML file).
The site is public like the repo: it holds metadata only, no data rows, and the job refuses to publish if the file
contains the Snowflake account name or key material. A docs failure never fails the data run.

## Executive dashboard on Azure Container Apps (`dashboard/`)
React + FastAPI in **one container** (FastAPI serves the React build), on Azure Container Apps (Consumption plan,
scales to zero, free monthly grant) in **francecentral**. All stages share ONE classic environment
(`infra/shared/dashboard`): Azure's newer "Express" environments support neither built-in auth nor Key Vault
references, the subscription allows a single classic environment, and germanywestcentral offers Express only.

```
browser ─► Entra sign-in (Container Apps built-in auth, app "RideNest Executive Dashboard (<env>)", assignment required)
        ─► ca-ridenest-dash-<env>-<sfx>  FastAPI /api/*  +  React build
        ─► Snowflake SVC_RIDENEST_<ENV>_BI (key pair from Key Vault) on WH_<ENV>_BI (own credit monitor)
        ─► GOLD exec_* (dbt/models/gold/exec): batch tables/views + exec_*_live views that read BRONZE directly
```
- **Freshness:** batch KPIs come from the nightly build (data through yesterday). Live fleet and weather read BRONZE
  directly, so they're minutes old with no dbt run every 10 minutes. `exec_freshness` drives the "data as of" badge
  (batch SLA 48 h, stream 30 min). The API caches 5 min (batch) / 1 min (live); Snowflake's result cache answers repeats.
- **Sign-in:** `infra/bootstrap/dashboard.tf` (run once by the owner) creates the Entra apps, assigns viewers
  (`dashboard_viewer_object_ids`), stores the client secret in each env's Key Vault and lets each CI deploy identity
  update only its own app (Graph `Application.ReadWrite.OwnedBy`). App IDs → GitHub variable `DASHBOARD_APPS`.
  Only `/api/health` is reachable without sign-in (CI smoke tests; no business data).
- **Rollout gate:** the repo variable `DASHBOARD_ENVS` lists the envs where the dashboard (infra root and app) is
  deployed. It stays `dev` until the owner approves the layout live on dev; then `dev,preprod,prod`.
- **One-time:** the GHCR package `ridenest-dashboard` must be **public** (Container Apps pulls without credentials);
  the deploy stops with a link if it isn't.
- **Local:** `cd dashboard/api && pip install -r requirements-dev.txt && pytest`; run against dev with the BI key
  (`SNOWFLAKE_*` env vars, see `app/settings.py`) via `uvicorn app.main:app --port 8765`, and
  `cd dashboard/web && npm ci && npm run dev` (proxies `/api` to :8765).

## Executive dashboard in Microsoft Fabric (`fabric/`)
The executive layer runs in a separate Microsoft Fabric tenant (not the Azure tenant): one workspace per env on the
Fabric trial capacity, reading Snowflake GOLD through a read-only BI user per env (`SVC_RIDENEST_<ENV>_BI`, key-pair).

```
GitHub fabric/ ──deploy.py──► RideNest-dev ──promote.py preprod──► RideNest-preprod ──promote.py prod──► RideNest-prod
(TMDL source)                  Development        Fabric deployment pipeline "RideNest"         Test → Production
```

| File | Purpose |
|---|---|
| `RideNestExecutive.SemanticModel/` | Semantic model as code (TMDL): 3 dimensions, 5 GOLD marts, 36 executive measures, Snowflake import |
| `deploy.py <env>` | Publish the model from the repo into a workspace (fabric-cicd). Normally only `dev` |
| `pipeline_setup.py` | Create the deployment pipeline "RideNest" and assign the three workspaces (idempotent) |
| `promote.py <preprod\|prod>` | Promote one stage through the pipeline, then set that env's Snowflake parameters, bind and refresh |
| `connect.py <env>` | Create/update the Fabric connection `ridenest-snowflake-<env>` (key-pair from that env's Key Vault), bind, refresh |

Auth: an Azure CLI login to the Fabric tenant kept apart from the RideNest one
(`AZURE_CONFIG_DIR=~/.azure-fabric az login --allow-no-subscriptions`). The Fabric tenant does not allow app
registrations, so deploys run as the signed-in user for now; Fabric's API cannot create deployment rules, which is why
`promote.py` sets the per-env parameters right after each promotion.

## Running Terraform locally
```bash
az login
# Azure
# each root needs a git-ignored local.auto.tfvars with subscription_id (+ admin_object_ids / snowflake_sp_object_id)
cd infra/envs/dev && terraform init -backend-config=../backend.hcl && terraform plan
# Snowflake (needs the env vars below)
export SNOWFLAKE_ORGANIZATION_NAME=... SNOWFLAKE_ACCOUNT_NAME=... SNOWFLAKE_USER=TERRAFORM_SVC \
       SNOWFLAKE_AUTHENTICATOR=SNOWFLAKE_JWT SNOWFLAKE_PRIVATE_KEY="$(cat ~/.snowflake/keys/ridenest_terraform_rsa_key.p8)"
cd infra/envs/dev/snowflake && terraform init -backend-config=../../backend.hcl && terraform plan
```

## Status
- [x] Bootstrap (RG, state, deploy identities)
- [x] Azure dev / preprod / prod
- [x] Snowflake dev / preprod / prod, incl. cross-cloud read of the Azure bronze container (verified with LIST @ADLS_STAGE)
- [x] GitHub repo + Actions (`infra.yml`): PR plan, dev → preprod → prod (approval)
- [x] Generator → ADF → BRONZE (dev: 7 days; preprod/prod: 1 year)
- [x] dbt SILVER (dev + preprod built; prod via dbt CI/CD, next)
- [x] dbt GOLD (dev + preprod built)
- [x] dbt CI/CD (PR schemas, dev → preprod → prod)
- [x] Scheduled daily runs (generator → ADF → dbt), preprod + prod together at 02:30 UTC (identical data)
- [x] Failure alerts (GitHub issue per env, auto-closed on recovery)
- [x] Data catalog site (dbt docs on GitHub Pages, refreshed nightly)
- [ ] External APIs every 10 min (Functions → bronze → Snowpipe → dbt): code + CI/CD in place; per-env Snowpipe consent pending

## High-frequency telemetry (1 Hz, Tel Aviv): load sessions

```
stream/generator (5,000 scooters @ 1 Hz, one Kafka record per 10-s upload, deterministic)
  -> Event Hubs Standard (per session)  -> Kafka Connect + Snowflake connector v4 (one per env, Snowpipe Streaming)
  -> RIDENEST_<ENV>.BRONZE.RAW_HF_TELEMETRY
  -> Dynamic Tables on WH_<ENV>_STREAM (own resource monitor): SILVER hf_telemetry_readings
     -> GOLD hf_vehicle_minute, hf_hex_5min, hf_alerts (crash / theft / Tayelet speeding / battery pack)
  -> exec_hf_* views -> dashboard "Live safety"
```

- Run: Actions › **load-session** (target `dev` or `preprod+prod`, ≤ 5,000 scooters, ≤ 180 min). Everything Azure-side
  is created for the session and always torn down. preprod and prod read the same hub, so their data is identical.
- Cost guardrails: Event Hubs auto-inflate off; Snowflake `RM_RIDENEST_<ENV>_STREAM` (dev 4 / preprod 23 / prod 23
  credits per month, hard suspend); Azure budget $60 with alerts at ~$40 / ~$55.
- Images: `stream-images.yml` → `ghcr.io/arikhp/ridenest-hf-{generator,connect}:main`.

"""Operational purpose of each Snowflake object, in one plain sentence, for the Admin screen's tooltips.

What reads what was checked against dashboard/api/app/queries.py (dashboard) and fabric/RideNestExecutive.SemanticModel
(Fabric executive report). Objects not listed here fall back to their Snowflake comment (dbt descriptions are persisted
with persist_docs), then to a generic sentence for their kind.
"""

FABRIC = "also read by the Fabric executive report"

PURPOSE: dict[str, str] = {
    # ---- Ingestion (Snowpipes)
    "PIPE_API_VEHICLE_TELEMETRY": "Brings live scooter positions and battery levels into Snowflake minutes after they happen.",
    "PIPE_API_WEATHER": "Brings the current weather for each city into Snowflake every 10 minutes.",
    "PIPE_APP_EVENTS": "Brings the app clickstream into Snowflake every 30 minutes; the lost-rides radar starts here.",
    # ---- BRONZE (raw, as it arrived)
    "RAW_API_VEHICLE_TELEMETRY": "Untouched vehicle readings; the live fleet tiles and the vehicle map read it directly.",
    "RAW_API_WEATHER": "Untouched weather readings; the live weather tile reads it directly.",
    "RAW_APP_EVENTS": "Every app tap, search and ride exactly as it arrived; the raw material for the demand numbers.",
    "RAW_BILLING_PAYMENTS": "Nightly copy of payments from billing; the source of collected revenue.",
    "RAW_BILLING_PROMO_CODES": "Nightly copy of promo codes, so discounts can be explained in revenue.",
    "RAW_BILLING_RIDERS": "Nightly copy of rider accounts; holds personal data, so it never leaves Bronze and Silver.",
    "RAW_FLEET_MAINTENANCE": "Nightly copy of repair tickets; drives maintenance cost and downtime reporting.",
    "RAW_FLEET_VEHICLES": "Nightly fleet snapshot: which vehicles exist, where they live and whether they can ride.",
    "RAW_REF_PRICING": "Price list per city, used to value trips and lost rides.",
    "RAW_REF_ZONES": "Zone map per city, used to place every trip and search in a neighbourhood.",
    "RAW_TRIP_EVENTS": "Nightly copy of ride start and end events; every trip is built from it.",
    # ---- SILVER (clean)
    "APP_EVENTS": "Cleans the app clickstream every 30 minutes so the demand numbers can be built on it.",
    "CITIES": "The cities we operate in and their tariffs.",
    "FX_RATES_TO_EUR": "Exchange rates, so every city's money can be reported in euros.",
    "MAINTENANCE_TICKETS": "Clean repair tickets, including which ones are still open.",
    "PAYMENTS": "Clean payments in euros; the basis for collected revenue.",
    "PROMO_CODES": "Clean promo codes and their discounts.",
    "RIDERS": "Current rider accounts; contains personal data, so the dashboard never reads it.",
    "TRIPS": "Every trip with its start, end, duration and zones; the heart of all trip reporting.",
    "TRIPS_REJECTED": "Trips we left out and why; check it first when trip counts look too low.",
    "TRIP_EVENTS": "Ride events with duplicate deliveries removed.",
    "VEHICLES": "The current details of every vehicle.",
    "VEHICLE_STATUS_DAILY": "Each vehicle's end-of-day status; tells how much of the fleet was usable.",
    "VEHICLE_TELEMETRY": "Vehicle readings with duplicates removed, kept for fleet history.",
    "WEATHER_OBSERVATIONS": "Weather per city over time, to compare rides against the weather.",
    "ZONES": "Zones and their centre points, used to map trips and searches.",
    # ---- GOLD dynamic tables (every 30 minutes)
    "APP_SESSIONS": "One line per app visit and how it ended; the base of the lost-rides numbers.",
    "DEMAND_FUNNEL_30MIN": "From app open to ride per zone, every 30 minutes; behind conversion and lost rides.",
    "UNMET_DEMAND_HEX_30MIN": "Where riders found no scooter nearby, per map hexagon, every 30 minutes.",
    "APP_HEALTH_30MIN": "Unlock failures, payment failures and app errors every 30 minutes; behind the app-health tiles.",
    # ---- GOLD tables (nightly)
    "DIM_CITY": f"City reference used by every report; {FABRIC}.",
    "DIM_DATE": f"Calendar with weekends and peak days, so reports line up by day; {FABRIC}.",
    "DIM_ZONE": f"Zone reference for zone rankings and maps; {FABRIC}.",
    "DIM_RIDER": "Riders without personal data, for rider counts and retention.",
    "DIM_VEHICLE": "Vehicle reference for fleet reports.",
    "EXEC_KPI_DAILY": "Daily trips, riders and revenue per city; feeds the headline KPIs, the daily trend and revenue by city.",
    "EXEC_REVENUE_MONTHLY": "Monthly revenue per city; feeds the monthly revenue chart.",
    "EXEC_TRIP_HEX_DAILY": "Trip starts and ends per map hexagon; feeds the demand layer of the map.",
    "FCT_TRIPS": "Every valid trip and what it paid; the source of truth for trip and revenue numbers.",
    "FCT_VEHICLE_DAY": "Each vehicle each day: usable or not and how much it rode; drives fleet utilisation.",
    "FCT_VEHICLE_TELEMETRY_HOURLY": "Hourly battery and movement per vehicle, for fleet health history.",
    "FCT_CITY_WEATHER_HOURLY": "Hourly weather per city, ready to compare with trips.",
    "MART_CITY_WEATHER_DAILY": "Each city's daily weather next to its trips, to explain weather-driven dips.",
    "MART_FLEET_UTILIZATION_DAILY": f"Daily fleet usage per city; feeds the fleet efficiency chart; {FABRIC}.",
    "MART_MAINTENANCE_MONTHLY": f"Monthly repairs and their cost; feeds the maintenance chart; {FABRIC}.",
    "MART_REVENUE_DAILY": f"Daily revenue per city, the agreed revenue numbers; {FABRIC}.",
    "MART_RIDER_RETENTION_MONTHLY": f"How many riders come back month after month; feeds the retention curves; {FABRIC}.",
    "MART_ZONE_DAILY": f"Trips and revenue per zone per day; feeds the top-zones ranking; {FABRIC}.",
    # ---- GOLD views (what the dashboard reads)
    "EXEC_DEMAND_SUMMARY": "Feeds the lost-rides tiles in the Demand section.",
    "EXEC_DEMAND_TREND": "Feeds the 30-minute demand trend chart in the Demand section.",
    "EXEC_REBALANCE_ZONES": "Feeds the 'where to send scooters now' list in the Demand section.",
    "EXEC_UNMET_HEX": "Feeds the 'no scooter nearby' heatmap in the Demand section.",
    "EXEC_FLEET_DAILY": "Feeds the trips-per-vehicle KPI and the fleet efficiency chart.",
    "EXEC_FLEET_LIVE": "Feeds the live fleet tiles in Right now.",
    "EXEC_FLEET_POSITIONS_LIVE": "Feeds the live vehicle positions on the map.",
    "EXEC_WEATHER_LIVE": "Feeds the live weather tile in Right now.",
    "EXEC_FRESHNESS": "Feeds the 'data through' badge at the top of the dashboard.",
    "EXEC_MAINTENANCE_MONTHLY": "Feeds the maintenance by issue chart.",
    "EXEC_RETENTION_MONTHLY": "Feeds the retention curves.",
    "EXEC_ZONE_DAILY": "Feeds the top-zones ranking.",
}

GENERIC = {
    "pipe": "Loads new files from the Azure lake into Snowflake.",
    "table": "Stores data for the reports built on top of it.",
    "dynamic_table": "Keeps itself up to date from the tables it reads.",
    "view": "Shapes data for whoever reads it.",
}


def purpose(name: str, kind: str, comment: str | None) -> str:
    if name in PURPOSE:
        return PURPOSE[name]
    if comment:
        first = comment.strip().split(". ")[0].rstrip(".")
        return f"{first}."
    return GENERIC.get(kind, "")

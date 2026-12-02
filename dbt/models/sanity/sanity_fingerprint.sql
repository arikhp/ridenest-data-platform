{{ config(grants={'select': sanity_readers(with_twin=true)}) }}
-- A fingerprint of the batch tables: row count and a checksum of every row. Preprod and prod load the same data, so
-- their fingerprints must be identical; the Sanity app compares this view with the twin env's. Counts and hashes only,
-- no rows, which is why the twin env's READER may read it. Streaming tables (live API pulls) are left out: two envs
-- poll seconds apart and legitimately differ.
{% set tables = [
    ('SILVER', 'trips', 'started_at_utc'),
    ('SILVER', 'payments', 'paid_at_utc'),
    ('GOLD', 'fct_trips', 'started_at_utc'),
    ('GOLD', 'fct_vehicle_day', 'snapshot_date'),
    ('GOLD', 'mart_revenue_daily', 'date_day'),
    ('GOLD', 'mart_zone_daily', 'date_day'),
] %}
{% for layer, model, ts in tables %}
select
    '{{ layer }}'                            as layer,
    '{{ model | upper }}'                    as table_name,
    count(*)::number                         as row_count,
    hash_agg(*)::varchar                     as checksum,
    max({{ ts }})::varchar                   as newest
from {{ ref(model) }}
{% if not loop.last %}union all{% endif %}
{% endfor %}

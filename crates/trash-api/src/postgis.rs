use crate::{
    query::Nearby,
    snapshot::{Dataset, Metadata},
};
use anyhow::{Context, Result};
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, types::Json, PgPool};

pub async fn connect(url: &str) -> Result<PgPool> {
    Ok(PgPoolOptions::new().max_connections(8).connect(url).await?)
}

pub async fn import(pool: &PgPool, data: &Dataset) -> Result<()> {
    let mut tx = pool.begin().await?;
    // One writer at a time. Readers retain their old snapshot until the transaction commits.
    sqlx::query("SELECT pg_advisory_xact_lock(928714029)")
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(include_str!("schema.sql"))
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM trash_guide.features")
        .execute(&mut *tx)
        .await?;
    for (layer, rows) in [("stops", &data.stops), ("facilities", &data.facilities)] {
        for batch in rows.chunks(500) {
            sqlx::query(r#"
                INSERT INTO trash_guide.features (layer, source_id, id, area, data, position)
                SELECT $1, r->>'source_id', r->>'id', r->>'area', r,
                       ST_SetSRID(ST_MakePoint((r->>'lon')::float8, (r->>'lat')::float8), 4326)::geography
                FROM jsonb_array_elements($2::jsonb) r"#)
                .bind(layer).bind(Json(batch)).execute(&mut *tx).await?;
        }
    }
    sqlx::query("INSERT INTO trash_guide.metadata (id,data) VALUES (1,$1) ON CONFLICT (id) DO UPDATE SET data=excluded.data")
        .bind(Json(&data.meta)).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn metadata(pool: &PgPool) -> Result<Metadata> {
    let (value,): (Json<Metadata>,) =
        sqlx::query_as("SELECT data FROM trash_guide.metadata WHERE id=1")
            .fetch_one(pool)
            .await
            .context("import the published snapshots before serving PostGIS")?;
    Ok(value.0)
}

pub async fn nearby(pool: &PgPool, layer: &str, q: &Nearby) -> Result<Vec<Value>> {
    let rows: Vec<(Json<Value>, Option<f64>)> = sqlx::query_as(
        r#"
        WITH origin AS (
            SELECT ST_SetSRID(ST_MakePoint($7::float8, $6::float8),4326)::geography AS p
        )
        SELECT data, ST_Distance(position, origin.p, false) AS distance
        FROM trash_guide.features, origin
        WHERE layer = $1 AND ($2::text IS NULL OR area = $2)
            AND ($3::text IS NULL OR data->>'district' = $3)
            AND ($4::text IS NULL OR data->>'kind' = $4)
            AND (origin.p IS NULL OR position IS NOT NULL)
            AND ($8::float8 IS NULL OR ST_DWithin(position, origin.p, $8, false))
            AND (($5::text IS NULL AND ($9::int IS NULL OR data->'service_days' @> to_jsonb($9))) OR EXISTS (
                SELECT 1 FROM jsonb_each(data->'days') s
                WHERE ($5 IS NULL OR s.key = $5) AND jsonb_array_length(s.value) > 0
                    AND ($9 IS NULL OR s.value @> to_jsonb($9))))
        ORDER BY position <-> origin.p, source_id COLLATE "C", id COLLATE "C"
        LIMIT $10 OFFSET $11"#,
    )
    .bind(layer)
    .bind(&q.area)
    .bind(&q.district)
    .bind(&q.kind)
    .bind(&q.stream)
    .bind(q.lat)
    .bind(q.lon)
    .bind(q.radius_m)
    .bind(q.day.map(i32::from))
    .bind(i64::from(q.limit.unwrap_or(50)))
    .bind(i64::from(q.offset.unwrap_or(0)))
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(Json(mut row), distance)| {
            if let Some(d) = distance {
                row["distance_m"] = json!(d.round() as i64);
            }
            row
        })
        .collect())
}

pub async fn route(pool: &PgPool, area: &str, id: &str) -> Result<Vec<Value>> {
    let rows: Vec<(Json<Value>,)> = sqlx::query_as(
        r#"
        SELECT data FROM trash_guide.features
        WHERE layer = 'stops' AND area = $1 AND data->>'route_id' = $2
        ORDER BY (data->>'sequence')::bigint, source_id COLLATE "C", id COLLATE "C""#,
    )
    .bind(area)
    .bind(id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(Json(row),)| row).collect())
}

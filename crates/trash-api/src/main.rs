mod native_reminders;
#[cfg(feature = "postgis")]
mod postgis;
mod query;
mod reminders;
mod snapshot;

use anyhow::{bail, Context, Result};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use query::Nearby;
use serde::Deserialize;
use serde_json::{json, Value};
use snapshot::{Dataset, Metadata};
use std::{
    env,
    path::{Path, PathBuf},
    sync::Arc,
};
use tower_http::{compression::CompressionLayer, services::ServeDir};

enum Store {
    Snapshot(Dataset),
    #[cfg(feature = "postgis")]
    Postgis(sqlx::PgPool),
}

type ApiResult = Result<Json<Value>, (StatusCode, Json<Value>)>;

fn error(code: StatusCode, message: impl AsRef<str>) -> (StatusCode, Json<Value>) {
    (code, Json(json!({"error": message.as_ref()})))
}

fn internal(err: anyhow::Error) -> (StatusCode, Json<Value>) {
    eprintln!("Local collection query failed: {err:#}");
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "Collection data is temporarily unavailable.",
    )
}

async fn nearby(store: &Store, stops: bool, mut q: Nearby) -> ApiResult {
    q.validate(stops)
        .map_err(|s| error(StatusCode::BAD_REQUEST, s))?;
    let rows = match store {
        Store::Snapshot(d) => q.rows(if stops { &d.stops } else { &d.facilities }),
        #[cfg(feature = "postgis")]
        Store::Postgis(pool) => {
            postgis::nearby(pool, if stops { "stops" } else { "facilities" }, &q)
                .await
                .map_err(internal)?
        }
    };
    Ok(Json(json!({"records": rows})))
}

async fn stops(State(store): State<Arc<Store>>, Query(q): Query<Nearby>) -> ApiResult {
    nearby(&store, true, q).await
}

async fn facilities(State(store): State<Arc<Store>>, Query(q): Query<Nearby>) -> ApiResult {
    nearby(&store, false, q).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Route {
    area: String,
    id: String,
}

async fn route(State(store): State<Arc<Store>>, Query(q): Query<Route>) -> ApiResult {
    let rows = match store.as_ref() {
        Store::Snapshot(d) => query::route(&d.stops, &q.area, &q.id),
        #[cfg(feature = "postgis")]
        Store::Postgis(pool) => postgis::route(pool, &q.area, &q.id)
            .await
            .map_err(internal)?,
    };
    if rows.is_empty() {
        return Err(error(StatusCode::NOT_FOUND, "Unknown route for this area."));
    }
    Ok(Json(
        json!({"area": q.area, "route_id": q.id, "records": rows}),
    ))
}

async fn read_meta(store: &Store) -> Result<Metadata> {
    match store {
        Store::Snapshot(data) => Ok(data.meta.clone()),
        #[cfg(feature = "postgis")]
        Store::Postgis(pool) => postgis::metadata(pool).await,
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Calendar {
    area: String,
}

async fn calendar(State(store): State<Arc<Store>>, Query(q): Query<Calendar>) -> ApiResult {
    let meta = read_meta(&store).await.map_err(internal)?;
    let calendar = meta
        .calendars
        .get(&q.area)
        .ok_or_else(|| error(StatusCode::NOT_FOUND, "No reviewed calendar for this area."))?;
    Ok(Json(calendar.clone()))
}

async fn sources(State(store): State<Arc<Store>>) -> ApiResult {
    Ok(Json(read_meta(&store).await.map_err(internal)?.sources))
}

fn snapshot_path(dist: &Path) -> PathBuf {
    if let Some(path) = env::var_os("TRASH_SNAPSHOTS") {
        return path.into();
    }
    let path = dist.join("data/snapshots");
    if path.is_dir() {
        path
    } else {
        PathBuf::from("data/snapshots")
    }
}

async fn open_public_link(
    axum::extract::OriginalUri(uri): axum::extract::OriginalUri,
) -> Result<axum::response::Redirect, StatusCode> {
    use trash_core::destination::{Destination, HOST};
    Destination::from_url(&format!("https://{HOST}{uri}"))
        .and_then(|dest| dest.web_fragment())
        .map(|location| axum::response::Redirect::temporary(&location))
        .ok_or(StatusCode::NOT_FOUND)
}

#[tokio::main]
async fn main() -> Result<()> {
    let dist = PathBuf::from(env::var_os("TRASH_DIST").unwrap_or_else(|| "dist".into()));
    let dir = snapshot_path(&dist);
    let args: Vec<_> = env::args().skip(1).collect();
    let import = match args.as_slice() {
        [] => false,
        [cmd] if cmd == "import" => true,
        _ => bail!("usage: trash-api [import]"),
    };
    let store = if let Ok(url) = env::var("TRASH_DATABASE_URL") {
        #[cfg(feature = "postgis")]
        {
            let pool = postgis::connect(&url).await?;
            if import {
                let data = snapshot::load(&dir)?;
                postgis::import(&pool, &data).await?;
                println!(
                    "Imported {} stops and {} facilities.",
                    data.stops.len(),
                    data.facilities.len()
                );
                return Ok(());
            }
            postgis::metadata(&pool).await?;
            Store::Postgis(pool)
        }
        #[cfg(not(feature = "postgis"))]
        {
            let _ = url;
            bail!("compile trash-api with --features postgis to use TRASH_DATABASE_URL");
        }
    } else {
        if import {
            bail!("set TRASH_DATABASE_URL for the import command");
        }
        Store::Snapshot(snapshot::load(&dir).with_context(|| format!("loading {}", dir.display()))?)
    };
    let mut app = Router::new()
        .route("/api/stops", get(stops))
        .route("/api/facilities", get(facilities))
        .route("/api/routes", get(route))
        .route("/api/calendars", get(calendar))
        .route("/api/sources", get(sources))
        .with_state(Arc::new(store))
        .route("/open/{area}/{kind}/{id}", get(open_public_link))
        .merge(reminders::routes(&dist)?)
        .merge(native_reminders::routes(&dist)?);
    if dist.join("index.html").is_file() {
        app = app.fallback_service(ServeDir::new(dist));
    }
    let address = env::var("TRASH_LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!(
        "Elise, Wait! is running at http://{}",
        listener.local_addr()?
    );
    axum::serve(listener, app.layer(CompressionLayer::new())).await?;
    Ok(())
}

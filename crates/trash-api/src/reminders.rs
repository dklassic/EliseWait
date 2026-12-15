use crate::{error, internal, ApiResult};
use anyhow::{Context, Result};
use axum::{
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    env,
    fs::File,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;
use web_push::{
    ContentEncoding, HyperWebPushClient, PartialVapidSignatureBuilder, SubscriptionInfo,
    VapidSignatureBuilder, WebPushClient, WebPushError, WebPushMessageBuilder,
};

struct Sender {
    db: PathBuf,
    dist: PathBuf,
    checks: tokio::sync::Semaphore,
    key: PartialVapidSignatureBuilder,
    subject: String,
    client: HyperWebPushClient,
}

#[derive(Deserialize, Serialize)]
struct Reminder {
    token: String,
    subscription: SubscriptionInfo,
    pickup: i64, // Unix seconds
    minutes: i64,
    spot: String,
    english: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    weekly: Option<WeeklyStop>,
}

#[derive(Deserialize, Serialize)]
struct WeeklyStop {
    area: String,
    kind: String,
    stop: String,
}

pub(crate) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn supported_endpoint(endpoint: &str) -> bool {
    let Ok(url) = Url::parse(endpoint) else {
        return false;
    };
    if url.as_str() != endpoint
        || url.fragment().is_some()
        || url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    let host = url.host_str().unwrap_or_default();
    host == "fcm.googleapis.com"
        || host == "updates.push.services.mozilla.com"
        || host == "web.push.apple.com"
        || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com")
}

fn valid_token(token: &str) -> bool {
    token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

async fn save(State(sender): State<Arc<Sender>>, Json(mut r): Json<Reminder>) -> ApiResult {
    let time = now();
    let keys = &r.subscription.keys;
    if !valid_token(&r.token)
        || !supported_endpoint(&r.subscription.endpoint)
        || !URL_SAFE_NO_PAD
            .decode(&keys.auth)
            .is_ok_and(|b| b.len() == 16)
        || !URL_SAFE_NO_PAD
            .decode(&keys.p256dh)
            .is_ok_and(|b| b.len() == 65 && b[0] == 4)
        || r.spot.trim().is_empty()
        || r.spot.len() > 800
        || !(0..7 * 24 * 60).contains(&r.minutes)
        || r.pickup <= time
        || r.pickup > time + 7 * 86400
    {
        return Err(error(StatusCode::BAD_REQUEST, "Invalid pickup reminder"));
    }
    let due = r.pickup - r.minutes * 60;
    if due <= time {
        return Err(error(StatusCode::CONFLICT, "Reminder time has passed"));
    }
    if let Some(rule) = &r.weekly {
        if !matches!(rule.kind.as_str(), "facility" | "stop")
            || rule.stop.len() > 256
            || rule.area.len() > 80
        {
            return Err(error(StatusCode::BAD_REQUEST, "Invalid weekly stop"));
        }
        r.spot = sender
            .scheduled_spot(rule, r.pickup)
            .await
            .map_err(internal)?
            .ok_or_else(|| {
                error(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "Pickup unavailable in the current timetable",
                )
            })?;
    }
    let data = serde_json::to_string(&r).map_err(|e| internal(e.into()))?;
    Connection::open(&sender.db)
        .and_then(|db| {
            db.execute(
                "INSERT OR REPLACE INTO reminders(token,due,expires,data) VALUES (?1,?2,?3,?4)",
                params![r.token, due, r.pickup + 60, data],
            )
        })
        .map_err(|e| internal(e.into()))?;
    Ok(Json(json!({"saved":true})))
}

#[derive(Deserialize)]
struct Cancel {
    token: String,
}

async fn cancel(State(sender): State<Arc<Sender>>, Json(r): Json<Cancel>) -> ApiResult {
    Connection::open(&sender.db)
        .and_then(|db| db.execute("DELETE FROM reminders WHERE token=?1", [r.token]))
        .map_err(|e| internal(e.into()))?;
    Ok(Json(json!({"cancelled":true})))
}

pub(crate) async fn scheduled_spot(
    dist: &Path,
    area: &str,
    kind: &str,
    stop: &str,
    pickup: i64,
) -> Result<Option<String>> {
    let output = tokio::time::timeout(
        Duration::from_secs(10),
        tokio::process::Command::new("node")
            .current_dir(dist)
            .args([
                "--input-type=module",
                "-e",
                include_str!("check-pickup.mjs"),
                "--",
                area,
                kind,
                stop,
                &pickup.to_string(),
            ])
            .kill_on_drop(true)
            .output(),
    )
    .await??;
    anyhow::ensure!(
        output.status.success(),
        "Unable to read the deployed pickup timetable"
    );
    Ok(serde_json::from_slice(&output.stdout)?)
}

impl Sender {
    async fn scheduled_spot(&self, rule: &WeeklyStop, pickup: i64) -> Result<Option<String>> {
        let _permit = self.checks.acquire().await?;
        scheduled_spot(&self.dist, &rule.area, &rule.kind, &rule.stop, pickup).await
    }

    async fn send(&self, r: &Reminder) -> Result<(), WebPushError> {
        let mut signature = self.key.clone().add_sub_info(&r.subscription);
        signature.add_claim("sub", self.subject.as_str());
        let mut msg = WebPushMessageBuilder::new(&r.subscription);
        msg.set_vapid_signature(signature.build()?);
        msg.set_ttl((r.pickup + 60 - now()).clamp(1, 86400) as u32);
        let payload =
            json!({"spot":r.spot,"pickup":r.pickup,"english":r.english,"tag":r.token}).to_string();
        msg.set_payload(ContentEncoding::Aes128Gcm, payload.as_bytes());
        self.client.send(msg.build()?).await
    }

    async fn process(&self) -> Result<bool> {
        let db = Connection::open(&self.db)?;

        let job = db
            .query_row(
                "SELECT id,data FROM reminders WHERE due<=?1 ORDER BY due LIMIT 1",
                [now()],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        let Some((id, data)) = job else {
            return Ok(false);
        };
        let mut r: Reminder = serde_json::from_str(&data)?;
        let retry = |db: &Connection| -> rusqlite::Result<usize> {
            db.execute(
                "UPDATE reminders SET due=?1 WHERE id=?2",
                params![now() + 15, id],
            )
        };
        let mut deliver = r.pickup + 60 > now();
        if let Some(rule) = &r.weekly {
            if deliver {
                match self.scheduled_spot(rule, r.pickup).await {
                    Ok(Some(spot)) => r.spot = spot,
                    Ok(None) => deliver = false,
                    Err(err) => {
                        retry(&db)?;
                        return Err(err);
                    }
                }
            }
        }
        if deliver
            && db.query_row(
                "SELECT EXISTS(SELECT 1 FROM reminders WHERE id=?1)",
                [id],
                |row| row.get::<_, bool>(0),
            )?
        {
            match tokio::time::timeout(Duration::from_secs(8), self.send(&r)).await {
                Ok(Ok(())) => {}
                Ok(Err(WebPushError::EndpointNotValid(_) | WebPushError::EndpointNotFound(_))) => {
                    db.execute("DELETE FROM reminders WHERE id=?1", [id])?;
                    return Ok(true);
                }
                _ => {
                    retry(&db)?;
                    return Ok(true);
                }
            }
        }
        if r.weekly.is_some() {
            r.pickup = next_week(r.pickup, r.minutes, now());
            db.execute(
                "UPDATE reminders SET due=?1, expires=?2, data=?3 WHERE id=?4",
                params![
                    r.pickup - r.minutes * 60,
                    r.pickup + 60,
                    serde_json::to_string(&r)?,
                    id
                ],
            )?;
        } else {
            db.execute("DELETE FROM reminders WHERE id=?1", [id])?;
        }
        Ok(true)
    }
}

// Taiwan uses UTC+8 year-round. Preserve the selected local weekday and clock
// time, advancing past any missed notification windows after a restart.
pub(crate) fn next_week(pickup: i64, minutes: i64, now: i64) -> i64 {
    const WEEK: i64 = 7 * 86400;
    let due = pickup - minutes * 60;
    pickup + ((now - due).max(0) / WEEK + 1) * WEEK
}

pub fn routes(dist: &Path) -> Result<Router> {
    let Some(path) = env::var_os("TRASH_VAPID_KEY") else {
        return Ok(Router::new());
    };
    let sender = Arc::new(Sender {
        dist: dist.to_path_buf(),
        checks: tokio::sync::Semaphore::new(2),
        key: VapidSignatureBuilder::from_pem_no_sub(File::open(path)?)?,
        subject: env::var("TRASH_VAPID_SUBJECT")
            .context("set TRASH_VAPID_SUBJECT to an operator contact URI")?,
        db: env::var_os("TRASH_REMINDER_DB")
            .unwrap_or_else(|| "pickup-reminders.sqlite3".into())
            .into(),
        client: HyperWebPushClient::new(),
    });
    Connection::open(&sender.db)?.execute_batch(
        "CREATE TABLE IF NOT EXISTS reminders(
        id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE NOT NULL, due INTEGER NOT NULL,
        expires INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS reminders_due ON reminders(due);",
    )?;
    let worker = sender.clone();
    tokio::spawn(async move {
        loop {
            match worker.process().await {
                Ok(true) => continue,
                Err(_) => eprintln!("Unable to process pickup reminder queue"),
                Ok(false) => {}
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
    Ok(Router::new()
        .route(
            "/api/reminders/key",
            get(|State(s): State<Arc<Sender>>| async move {
                Json(json!({"key": URL_SAFE_NO_PAD.encode(s.key.get_public_key())}))
            }),
        )
        .route("/api/reminders", post(save))
        .route("/api/reminders/cancel", post(cancel))
        .layer(DefaultBodyLimit::max(8192))
        .with_state(sender))
}

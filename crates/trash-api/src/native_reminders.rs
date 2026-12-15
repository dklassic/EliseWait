use crate::{
    error, internal,
    reminders::{now, scheduled_spot},
    ApiResult,
};
use anyhow::{Context, Result};
use axum::{
    extract::{DefaultBodyLimit, Path as Param, State},
    http::{header::CACHE_CONTROL, HeaderMap, HeaderValue, StatusCode as Status},
    middleware,
    response::Response,
    routing::{get, put},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env,
    future::Future,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::io::AsyncWriteExt;
use trash_core::destination::{Destination, Kind};

const WEEK: i64 = 604800;
const CLAIM_SECONDS: i64 = 45;
const TIMETABLE_TIMEOUT: Duration = Duration::from_secs(11);
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(17);
const ROOT: &str = "/api/native/v1";

#[derive(Serialize, Deserialize)]
struct Registration {
    platform: String,
    token: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct Request {
    request_id: String,
    area: String,
    kind: String,
    stop: String,
    pickup: i64,
    minutes: i64,
    weekly: bool,
    language: String,
    revision: Option<u32>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Job {
    id: String,
    area: String,
    kind: String,
    stop: String,
    pickup: i64,
    minutes: i64,
    weekly: bool,
    language: String,
    revision: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Delivery {
    Accepted,
    Expired,
    InvalidToken,
    Rejected,
    Retry,
    Unavailable,
}

impl Delivery {
    fn retryable(self) -> bool {
        matches!(self, Self::Retry | Self::Unavailable | Self::InvalidToken)
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum DeliveryReason {
    Accepted,
    Authorization,
    Configuration,
    Expired,
    InvalidToken,
    Network,
    ProviderError,
    RateLimited,
    Rejected,
    RunnerError,
    RunnerTimeout,
}

#[derive(Deserialize, Serialize)]
struct ProviderResult {
    outcome: Delivery,
    reason: DeliveryReason,
}

impl ProviderResult {
    fn diagnostic(&self, platform: &str) -> Option<Value> {
        if self.outcome == Delivery::Expired || !matches!(platform, "apns" | "fcm") {
            return None;
        }
        Some(json!({"event":"native_push_delivery", "provider":platform,
            "outcome":self.outcome, "reason":self.reason}))
    }
}

#[derive(Serialize)]
struct Message {
    url: String,
    occurrence: String,
    expires: i64,
    language: String,
    spot: String,
}

impl Job {
    fn message(&self, spot: String) -> Result<Message> {
        let date = chrono::DateTime::from_timestamp(self.pickup + 28800, 0)
            .context("Invalid pickup date")?;
        let url = Destination {
            area: self.area.clone(),
            kind: if self.kind == "facility" {
                Kind::Facility
            } else {
                Kind::Stop
            },
            id: self.stop.clone(),
            date: Some(date.format("%Y-%m-%d").to_string()),
            stream: None,
            language: Some(self.language.clone()),
            district: None,
            item: None,
            condition: None,
            village: None,
            days: None,
        }
        .public_url()
        .context("Invalid pickup destination")?;
        Ok(Message {
            url,
            occurrence: format!("{}:{}", self.id, self.pickup),
            expires: self.pickup + 60,
            language: self.language.clone(),
            spot: spot.chars().take(230).collect(),
        })
    }
}

struct Server {
    database: Option<PathBuf>,
    dist: PathBuf,
    credentials: Value,
    apns: bool,
    fcm: bool,
    web_push: bool,
    checks: tokio::sync::Semaphore,
}

fn hexadecimal(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn id(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, byte)| {
            if [8, 13, 18, 23].contains(&i) {
                byte == b'-'
            } else {
                byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
            }
        })
}

fn credential(headers: &HeaderMap, installation: &str) -> Result<[u8; 32], (Status, Json<Value>)> {
    if !id(installation) {
        return Err(error(Status::NOT_FOUND, "unknown_endpoint"));
    }
    let key = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| value.len() == 64 && hexadecimal(value))
        .ok_or_else(|| error(Status::UNAUTHORIZED, "installation_unauthorized"))?;
    Ok(Sha256::digest(key.as_bytes()).into())
}

fn validate(body: &Request, time: i64) -> Status {
    if !id(&body.request_id)
        || !matches!(body.kind.as_str(), "stop" | "facility")
        || body.area.is_empty()
        || body.area.len() > 32
        || !body
            .area
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c == b'-')
        || body.stop.is_empty()
        || body.stop.encode_utf16().count() > 160
        || body
            .stop
            .chars()
            .any(|c| c.is_control() || "/\\?#".contains(c))
        || matches!(body.stop.as_str(), "." | "..")
        || !matches!(body.language.as_str(), "en" | "zh-Hant-TW")
        || body.pickup % 60 != 0
        || body.pickup > time + WEEK
        || !(0..WEEK / 60).contains(&body.minutes)
        || body.revision == Some(0)
    {
        return Status::BAD_REQUEST;
    }
    if body.pickup <= time.saturating_add(body.minutes * 60) {
        Status::CONFLICT
    } else {
        Status::OK
    }
}

fn connect(state: &Server) -> Result<Connection, (Status, Json<Value>)> {
    let path = state
        .database
        .as_ref()
        .ok_or_else(|| error(Status::SERVICE_UNAVAILABLE, "transport_unavailable"))?;
    Connection::open(path).map_err(|err| internal(err.into()))
}

fn owner(
    db: &Connection,
    installation: &str,
    hash: &[u8; 32],
) -> rusqlite::Result<Option<(String, Option<String>, i64)>> {
    db.query_row(
        "SELECT hash,platform,token,generation FROM native_installations WHERE installation=?1",
        [installation],
        |row| {
            Ok((
                row.get::<_, Vec<u8>>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)?,
            ))
        },
    )
    .optional()
    .map(|value| {
        value
            .filter(|(stored, ..)| stored.as_slice().ct_eq(hash.as_slice()).into())
            .map(|(_, platform, token, generation)| (platform, token, generation))
    })
}

fn require_owner(
    db: &Connection,
    installation: &str,
    hash: &[u8; 32],
) -> Result<(String, Option<String>, i64), (Status, Json<Value>)> {
    owner(db, installation, hash)
        .map_err(|err| internal(err.into()))?
        .ok_or_else(|| error(Status::UNAUTHORIZED, "installation_unauthorized"))
}

impl Server {
    fn available(&self, platform: &str) -> bool {
        if platform == "apns" {
            self.apns
        } else {
            platform == "fcm" && self.fcm
        }
    }

    async fn spot(
        &self,
        area: &str,
        kind: &str,
        stop: &str,
        pickup: i64,
    ) -> Result<Option<String>> {
        let _permit = self.checks.acquire().await?;
        scheduled_spot(&self.dist, area, kind, stop, pickup).await
    }
}

async fn capabilities(State(sender): State<Arc<Server>>) -> ApiResult {
    Ok(Json(
        json!({"version":1,"web_push":sender.web_push,"apns":sender.apns,"fcm":sender.fcm}),
    ))
}

async fn register(
    State(sender): State<Arc<Server>>,
    Param(installation): Param<String>,
    headers: HeaderMap,
    Json(body): Json<Registration>,
) -> ApiResult {
    let hash = credential(&headers, &installation)?;
    let valid = match body.platform.as_str() {
        "apns" => (64..=512).contains(&body.token.len()) && hexadecimal(&body.token),
        "fcm" => {
            (20..=2048).contains(&body.token.len())
                && body
                    .token
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_-:".contains(&byte))
        }
        _ => false,
    };
    if !valid {
        return Err(error(Status::BAD_REQUEST, "invalid_provider"));
    }
    if !sender.available(&body.platform) {
        return Err(error(Status::SERVICE_UNAVAILABLE, "transport_unavailable"));
    }
    let mut db = connect(&sender)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| internal(err.into()))?;
    let exists = tx
        .query_row(
            "SELECT 1 FROM native_installations WHERE installation=?1",
            [&installation],
            |_| Ok(()),
        )
        .optional()
        .map_err(|err| internal(err.into()))?
        .is_some();
    if exists {
        let (platform, _, _) = require_owner(&tx, &installation, &hash)?;
        if platform != body.platform {
            return Err(error(Status::CONFLICT, "platform_changed"));
        }
        tx.execute("UPDATE native_installations SET token=?1,generation=generation+1 WHERE installation=?2",
            params![body.token, installation]).map_err(|err| internal(err.into()))?;
    } else {
        tx.execute("INSERT INTO native_installations(installation,hash,platform,token,generation) VALUES(?1,?2,?3,?4,1)",
            params![installation, hash.to_vec(), body.platform, body.token]).map_err(|err| internal(err.into()))?;
    }
    tx.commit().map_err(|err| internal(err.into()))?;
    Ok(Json(json!({"registered":true})))
}

fn stored_json(
    db: &Connection,
    sql: &str,
    installation: &str,
    key: &str,
) -> Result<Option<Value>, (Status, Json<Value>)> {
    let data: Option<String> = db
        .query_row(sql, [installation, key], |row| row.get(0))
        .optional()
        .map_err(|err| internal(err.into()))?;
    data.map(|data| serde_json::from_str(&data).map_err(|err| internal(err.into())))
        .transpose()
}

const RECEIPT: &str = "SELECT data FROM native_receipts WHERE installation=?1 AND request=?2";

fn replay(receipt: Value, job_id: &str) -> ApiResult {
    if receipt["id"].as_str() == Some(job_id) {
        Ok(Json(receipt))
    } else {
        Err(error(Status::CONFLICT, "request_id_reused"))
    }
}

async fn save(
    State(sender): State<Arc<Server>>,
    Param((installation, job_id)): Param<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Request>,
) -> ApiResult {
    save_at(&sender, installation, job_id, headers, body, now).await
}

async fn save_at(
    sender: &Server,
    installation: String,
    job_id: String,
    headers: HeaderMap,
    body: Request,
    clock: impl Fn() -> i64,
) -> ApiResult {
    let hash = credential(&headers, &installation)?;
    if !id(&job_id) {
        return Err(error(Status::NOT_FOUND, "unknown_endpoint"));
    }
    {
        let db = connect(sender)?;
        require_owner(&db, &installation, &hash)?;
        if let Some(receipt) = stored_json(&db, RECEIPT, &installation, &body.request_id)? {
            return replay(receipt, &job_id);
        }
    }
    let status = validate(&body, clock());
    if status != Status::OK {
        return Err(error(
            status,
            if status == Status::CONFLICT {
                "reminder_time_passed"
            } else {
                "invalid_reminder"
            },
        ));
    }
    let spot = sender
        .spot(&body.area, &body.kind, &body.stop, body.pickup)
        .await
        .map_err(|_| error(Status::SERVICE_UNAVAILABLE, "timetable_unavailable"))?;
    if spot.is_none() {
        return Err(error(Status::CONFLICT, "pickup_changed"));
    }
    let mut db = connect(sender)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| internal(err.into()))?;
    let (platform, token, _) = require_owner(&tx, &installation, &hash)?;
    if let Some(receipt) = stored_json(&tx, RECEIPT, &installation, &body.request_id)? {
        return replay(receipt, &job_id);
    }
    if token.is_none() || !sender.available(&platform) {
        return Err(error(Status::SERVICE_UNAVAILABLE, "transport_unavailable"));
    }
    let current = stored_json(
        &tx,
        "SELECT data FROM native_jobs WHERE installation=?1 AND id=?2",
        &installation,
        &job_id,
    )?;
    let revision = current
        .as_ref()
        .and_then(|job| job["revision"].as_u64())
        .map(|number| number as u32);
    if revision != body.revision {
        return Err(error(Status::CONFLICT, "reminder_changed"));
    }
    // Compare in the same write transaction as the insert, including edits
    // that would collide with a different reminder on this installation.
    let (count, duplicate): (u32, bool) = tx
        .query_row(
            "SELECT count(*), count(*) FILTER (WHERE id != ?2
                AND json_extract(data, '$.area') = ?3 AND json_extract(data, '$.kind') = ?4
                AND json_extract(data, '$.stop') = ?5 AND json_extract(data, '$.pickup') = ?6
                AND json_extract(data, '$.minutes') = ?7 AND json_extract(data, '$.weekly') = ?8)
             FROM native_jobs WHERE installation=?1",
            params![
                installation,
                job_id,
                body.area,
                body.kind,
                body.stop,
                body.pickup,
                body.minutes,
                body.weekly
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|err| internal(err.into()))?;
    if duplicate {
        return Err(error(Status::CONFLICT, "duplicate_reminder"));
    }
    if current.is_none() && count >= 32 {
        return Err(error(Status::CONFLICT, "too_many_reminders"));
    }
    let due = body.pickup - body.minutes * 60;
    if due <= clock() {
        return Err(error(Status::CONFLICT, "reminder_time_passed"));
    }
    let job = Job {
        id: job_id,
        area: body.area,
        kind: body.kind,
        stop: body.stop,
        pickup: body.pickup,
        minutes: body.minutes,
        weekly: body.weekly,
        language: body.language,
        revision: revision.unwrap_or_default() + 1,
    };
    let data = serde_json::to_string(&job).map_err(|err| internal(err.into()))?;
    tx.execute("INSERT OR REPLACE INTO native_jobs(installation,id,due,attempts,data) VALUES(?1,?2,?3,0,?4)",
        params![installation, job.id, due, data]).map_err(|err| internal(err.into()))?;
    tx.execute(
        "DELETE FROM native_job_claims WHERE installation=?1 AND id=?2",
        params![installation, job.id],
    )
    .map_err(|err| internal(err.into()))?;
    tx.execute(
        "INSERT INTO native_receipts(installation,request,data) VALUES(?1,?2,?3)",
        params![installation, body.request_id, data],
    )
    .map_err(|err| internal(err.into()))?;
    tx.execute(
        "DELETE FROM native_receipts WHERE installation=?1 AND rowid NOT IN
        (SELECT rowid FROM native_receipts WHERE installation=?1 ORDER BY rowid DESC LIMIT 128)",
        [&installation],
    )
    .map_err(|err| internal(err.into()))?;
    tx.commit().map_err(|err| internal(err.into()))?;
    Ok(Json(json!(job)))
}

async fn list(
    State(sender): State<Arc<Server>>,
    Param(installation): Param<String>,
    headers: HeaderMap,
) -> ApiResult {
    let hash = credential(&headers, &installation)?;
    let db = connect(&sender)?;
    let (_, token, _) = require_owner(&db, &installation, &hash)?;
    let mut query = db
        .prepare("SELECT data FROM native_jobs WHERE installation=?1 ORDER BY due")
        .map_err(|err| internal(err.into()))?;
    let mut reminders = Vec::new();
    for row in query
        .query_map([installation], |row| row.get::<_, String>(0))
        .map_err(|err| internal(err.into()))?
    {
        let row = row.map_err(|err| internal(err.into()))?;
        reminders.push(serde_json::from_str::<Value>(&row).map_err(|err| internal(err.into()))?);
    }
    Ok(Json(
        json!({"registered":token.is_some(),"reminders":reminders}),
    ))
}

async fn cancel(
    State(sender): State<Arc<Server>>,
    Param((installation, job)): Param<(String, String)>,
    headers: HeaderMap,
) -> ApiResult {
    let hash = credential(&headers, &installation)?;
    if !id(&job) {
        return Err(error(Status::NOT_FOUND, "unknown_endpoint"));
    }
    let mut db = connect(&sender)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| internal(err.into()))?;
    require_owner(&tx, &installation, &hash)?;
    tx.execute(
        "DELETE FROM native_jobs WHERE installation=?1 AND id=?2",
        params![installation, job],
    )
    .map_err(|err| internal(err.into()))?;
    tx.execute(
        "DELETE FROM native_job_claims WHERE installation=?1 AND id=?2",
        params![installation, job],
    )
    .map_err(|err| internal(err.into()))?;
    tx.commit().map_err(|err| internal(err.into()))?;
    Ok(Json(json!({"cancelled":true})))
}

struct Claim {
    installation: String,
    lease: String,
    original: String,
    attempts: u32,
    job: Job,
}

fn claim(path: &Path, time: i64) -> Result<Option<Claim>> {
    let mut db = Connection::open(path)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let pending = tx
        .query_row(
            "SELECT j.installation,j.data,j.attempts FROM native_jobs j
         LEFT JOIN native_job_claims c USING(installation,id)
         WHERE j.due<=?1 AND (c.lease IS NULL OR c.until<=?1) ORDER BY j.due,j.rowid LIMIT 1",
            [time],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, u32>(2)?,
                ))
            },
        )
        .optional()?;
    let Some((installation, original, attempts)) = pending else {
        return Ok(None);
    };
    let job: Job = serde_json::from_str(&original)?;
    let lease: String = tx.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
    tx.execute(
        "INSERT OR REPLACE INTO native_job_claims(installation,id,lease,until) VALUES(?1,?2,?3,?4)",
        params![installation, job.id, lease, time + CLAIM_SECONDS],
    )?;
    tx.commit()?;
    Ok(Some(Claim {
        installation,
        lease,
        original,
        attempts,
        job,
    }))
}

impl Claim {
    fn registration(
        &self,
        path: &Path,
        time: i64,
    ) -> Result<Option<(String, Option<String>, i64)>> {
        let registration = Connection::open(path)?
            .query_row(
                "SELECT i.platform,i.token,i.generation FROM native_jobs j
             JOIN native_installations i USING(installation)
             JOIN native_job_claims c USING(installation,id)
             WHERE j.installation=?1 AND j.id=?2 AND c.lease=?3 AND j.data=?4 AND c.until>?5",
                params![
                    self.installation,
                    self.job.id,
                    self.lease,
                    self.original,
                    time
                ],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        Ok(registration)
    }

    fn finish(
        self,
        path: &Path,
        outcome: Delivery,
        generation: Option<i64>,
        time: i64,
    ) -> Result<()> {
        let mut db = Connection::open(path)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if outcome == Delivery::InvalidToken {
            tx.execute("UPDATE native_installations SET token=NULL WHERE installation=?1 AND generation=?2",
                params![self.installation, generation])?;
        }
        let owns_claim = tx.execute(
            "DELETE FROM native_job_claims WHERE installation=?1 AND id=?2 AND lease=?3",
            params![self.installation, self.job.id, self.lease],
        )? > 0;
        if owns_claim {
            let mut job = self.job;
            let expires = job.pickup + 60;
            if outcome.retryable() && time < expires && self.attempts < 8 {
                let due = expires.min(time + (15 << self.attempts).min(300));
                tx.execute("UPDATE native_jobs SET due=?1,attempts=attempts+1 WHERE installation=?2 AND id=?3 AND data=?4",
                    params![due, self.installation, job.id, self.original])?;
            } else if job.weekly {
                job.pickup = crate::reminders::next_week(job.pickup, job.minutes, time);
                tx.execute(
                    "UPDATE native_jobs SET due=?1,attempts=0,data=?2 WHERE installation=?3 AND id=?4 AND data=?5",
                    params![job.pickup - job.minutes * 60, serde_json::to_string(&job)?,
                        self.installation, job.id, self.original],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM native_jobs WHERE installation=?1 AND id=?2 AND data=?3",
                    params![self.installation, job.id, self.original],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}

impl Server {
    async fn dispatch(&self, installation: Registration, message: Message) -> Result<Delivery> {
        let assembly = concat!(
            include_str!("../../../cloudflare/native-push.mjs"),
            "
",
            include_str!("send-native.mjs")
        );
        let input = serde_json::to_vec(&json!({"installation":installation,
            "message":message,"credentials":self.credentials}))?;
        let dispatch = tokio::time::timeout(PROVIDER_TIMEOUT, async {
            let mut child = tokio::process::Command::new("node")
                .args(["--input-type=module", "-e", assembly])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()?;
            child
                .stdin
                .take()
                .context("Provider stdin missing")?
                .write_all(&input)
                .await?;
            let result = child.wait_with_output().await?;
            anyhow::ensure!(result.status.success(), "Provider subprocess failed");
            Ok::<ProviderResult, anyhow::Error>(serde_json::from_slice(&result.stdout)?)
        })
        .await;
        let result = match dispatch {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => ProviderResult {
                outcome: Delivery::Retry,
                reason: DeliveryReason::RunnerError,
            },
            Err(_) => ProviderResult {
                outcome: Delivery::Retry,
                reason: DeliveryReason::RunnerTimeout,
            },
        };
        if let Some(event) = result.diagnostic(&installation.platform) {
            eprintln!("{event}");
        }
        Ok(result.outcome)
    }

    async fn process(&self, path: &Path) -> Result<bool> {
        self.process_one(path, now, |registration, message| {
            self.dispatch(registration, message)
        })
        .await
    }

    async fn process_one<F, Fut>(
        &self,
        path: &Path,
        clock: impl Fn() -> i64,
        send: F,
    ) -> Result<bool>
    where
        F: FnOnce(Registration, Message) -> Fut,
        Fut: Future<Output = Result<Delivery>>,
    {
        let Some(pending) = claim(path, clock())? else {
            return Ok(false);
        };
        let job = &pending.job;
        let expires = job.pickup + 60;
        let mut generation = None;
        let mut outcome = Delivery::Expired;
        if clock() < expires {
            let spot = tokio::time::timeout(
                TIMETABLE_TIMEOUT,
                self.spot(&job.area, &job.kind, &job.stop, job.pickup),
            )
            .await;
            match spot {
                Ok(Ok(Some(spot))) if clock() < expires => {
                    if let Some((platform, token, version)) = pending.registration(path, clock())? {
                        generation = Some(version);
                        outcome = match token {
                            Some(token) if self.available(&platform) => {
                                send(Registration { platform, token }, job.message(spot)?)
                                    .await
                                    .unwrap_or(Delivery::Retry)
                            }
                            _ => Delivery::Unavailable,
                        };
                    }
                }
                Err(_) | Ok(Err(_)) => outcome = Delivery::Retry,
                Ok(_) => (),
            }
        }
        pending.finish(path, outcome, generation, clock())?;
        Ok(true)
    }
}

fn config(name: &str) -> Option<String> {
    let value = env::var(name).ok()?;
    let data: Value = serde_json::from_str(&value).ok()?;
    let text = |field| data[field].as_str();
    let code = |field| {
        text(field).is_some_and(|code| {
            code.len() == 10
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
        })
    };
    let valid = match name {
        "NATIVE_APNS" => {
            matches!(text("environment"), Some("sandbox" | "production"))
                && code("team_id")
                && code("key_id")
                && text("topic").is_some_and(|topic| {
                    !topic.is_empty()
                        && topic
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || b".-".contains(&byte))
                })
        }
        "NATIVE_FCM" => {
            text("client_email").is_some()
                && text("project_id").is_some_and(|project| {
                    (5..=63).contains(&project.len())
                        && project.as_bytes()[0].is_ascii_lowercase()
                        && project.bytes().all(|byte| {
                            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'
                        })
                })
        }
        _ => false,
    };
    (valid && text("private_key").is_some()).then_some(value)
}

fn initialize(path: &Path) -> Result<()> {
    Connection::open(path)?.execute_batch("CREATE TABLE IF NOT EXISTS native_installations(
        installation TEXT PRIMARY KEY, hash BLOB NOT NULL, platform TEXT NOT NULL, token TEXT, generation INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS native_jobs(installation TEXT NOT NULL,id TEXT NOT NULL,due INTEGER NOT NULL,
        attempts INTEGER NOT NULL,data TEXT NOT NULL, UNIQUE(installation,id));
        CREATE INDEX IF NOT EXISTS native_due ON native_jobs(due);
        CREATE TABLE IF NOT EXISTS native_receipts(installation TEXT NOT NULL,request TEXT NOT NULL,
        data TEXT NOT NULL, UNIQUE(installation,request));
        CREATE TABLE IF NOT EXISTS native_job_claims(installation TEXT NOT NULL,id TEXT NOT NULL,
        lease TEXT NOT NULL,until INTEGER NOT NULL,PRIMARY KEY(installation,id));")?;
    Ok(())
}

pub fn routes(dist: &Path) -> Result<Router> {
    let apns = config("NATIVE_APNS");
    let fcm = config("NATIVE_FCM");
    let path = PathBuf::from(
        env::var_os("TRASH_REMINDER_DB").unwrap_or_else(|| "pickup-reminders.sqlite3".into()),
    );
    let database = (apns.is_some() || fcm.is_some() || path.is_file()).then_some(path);
    let state = Arc::new(Server {
        database,
        dist: dist.into(),
        credentials: json!({"NATIVE_APNS":apns,"NATIVE_FCM":fcm}),
        apns: apns.is_some(),
        fcm: fcm.is_some(),
        web_push: env::var_os("TRASH_VAPID_KEY").is_some(),
        checks: tokio::sync::Semaphore::new(2),
    });
    if let Some(db) = state.database.clone() {
        initialize(&db)?;
        if state.apns || state.fcm {
            let worker = state.clone();
            tokio::spawn(async move {
                loop {
                    if worker.process(&db).await.unwrap_or(false) {
                        continue;
                    }
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            });
        }
    }
    Ok(Router::new()
        .route(&format!("{ROOT}/capabilities"), get(capabilities))
        .route(
            &format!("{ROOT}/installations/{{installation}}"),
            put(register),
        )
        .route(
            &format!("{ROOT}/installations/{{installation}}/reminders"),
            get(list),
        )
        .route(
            &format!("{ROOT}/installations/{{installation}}/reminders/{{id}}"),
            put(save).delete(cancel),
        )
        .layer(DefaultBodyLimit::max(8192))
        .layer(middleware::map_response(
            |mut response: Response| async move {
                response
                    .headers_mut()
                    .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
                response
            },
        ))
        .with_state(state))
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    const SECRET: &str = "0000000000000000000000000000000000000000000000000000000000000000";
    static FIXTURE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

    #[derive(Deserialize)]
    struct ScheduledFixture {
        now: i64,
        installation: String,
        job_id: String,
        job: Request,
        guide: Value,
        snapshot: Value,
        facility_snapshot: Value,
        expected: Vec<Week>,
    }

    #[derive(Deserialize)]
    struct Week {
        pickup: i64,
        next_pickup: i64,
        sends: usize,
    }

    struct Fixture {
        data: ScheduledFixture,
        server: Arc<Server>,
        path: PathBuf,
    }

    impl Fixture {
        async fn new() -> Self {
            let data: ScheduledFixture = serde_json::from_str(include_str!(
                "../../../tests/fixtures/native-reminder-schedule.json"
            ))
            .unwrap();
            let root = env::temp_dir().join(format!(
                "elise-native-{}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                FIXTURE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(root.join("data/snapshots")).unwrap();
            fs::write(root.join("data/guide.json"), data.guide.to_string()).unwrap();
            fs::write(
                root.join("data/snapshots/fixture.json"),
                data.snapshot.to_string(),
            )
            .unwrap();
            fs::write(
                root.join("data/snapshots/fixture-facilities.json"),
                data.facility_snapshot.to_string(),
            )
            .unwrap();
            let web = Path::new(env!("CARGO_MANIFEST_DIR")).join("../trash-web/static");
            for entry in fs::read_dir(web).unwrap() {
                let entry = entry.unwrap();
                if entry.path().extension().is_some_and(|ext| ext == "js") {
                    fs::copy(entry.path(), root.join(entry.file_name())).unwrap();
                }
            }
            let path = root.join("native.sqlite");
            initialize(&path).unwrap();
            let server = Arc::new(Server {
                database: Some(path.clone()),
                dist: root,
                credentials: json!({}),
                apns: true,
                fcm: false,
                web_push: false,
                checks: tokio::sync::Semaphore::new(2),
            });
            let fixture = Self { data, server, path };
            fixture.rotate('a').await;
            fixture
        }

        fn headers() -> HeaderMap {
            let mut headers = HeaderMap::new();
            headers.insert("authorization", format!("Bearer {SECRET}").parse().unwrap());
            headers
        }

        async fn rotate(&self, character: char) {
            let response = register(
                State(self.server.clone()),
                Param(self.data.installation.clone()),
                Self::headers(),
                Json(Registration {
                    platform: "apns".into(),
                    token: character.to_string().repeat(64),
                }),
            )
            .await
            .unwrap();
            assert_eq!(response.0["registered"], true);
        }

        async fn save(&self, body: Request) -> ApiResult {
            self.save_as(&self.data.job_id, body).await
        }

        async fn save_as(&self, job_id: &str, body: Request) -> ApiResult {
            save_at(
                &self.server,
                self.data.installation.clone(),
                job_id.into(),
                Self::headers(),
                body,
                || self.data.now,
            )
            .await
        }

        async fn list(&self) -> Value {
            list(
                State(self.server.clone()),
                Param(self.data.installation.clone()),
                Self::headers(),
            )
            .await
            .unwrap()
            .0
        }

        async fn cancel(&self) {
            let cancelled = cancel(
                State(self.server.clone()),
                Param((self.data.installation.clone(), self.data.job_id.clone())),
                Self::headers(),
            )
            .await
            .unwrap();
            assert_eq!(cancelled.0["cancelled"], true);
        }

        fn due(&self) -> (i64, u32) {
            Connection::open(&self.path)
                .unwrap()
                .query_row(
                    "SELECT due,attempts FROM native_jobs WHERE id=?1",
                    [&self.data.job_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.server.dist);
        }
    }

    #[tokio::test]
    async fn duplicate_check_preserves_replays_and_distinct_leads() {
        let fixture = Fixture::new().await;
        let job = fixture.data.job.clone();
        let original = fixture.save(job.clone()).await.unwrap().0;
        assert_eq!(fixture.save(job.clone()).await.unwrap().0, original);
        let second = "00000000-0000-4000-8000-000000000002";
        let mut other = job.clone();
        other.request_id = "00000000-0000-4000-8000-000000000012".into();
        let (status, error) = fixture.save_as(second, other.clone()).await.unwrap_err();
        assert_eq!(status, Status::CONFLICT);
        assert_eq!(error.0["error"], "duplicate_reminder");
        other.request_id = "00000000-0000-4000-8000-000000000013".into();
        other.minutes = 2;
        assert_eq!(
            fixture.save_as(second, other.clone()).await.unwrap().0["revision"],
            1
        );
        other.request_id = "00000000-0000-4000-8000-000000000014".into();
        other.revision = Some(1);
        other.minutes = job.minutes;
        let (status, error) = fixture.save_as(second, other.clone()).await.unwrap_err();
        assert_eq!(status, Status::CONFLICT);
        assert_eq!(error.0["error"], "duplicate_reminder");
        other.request_id = "00000000-0000-4000-8000-000000000015".into();
        other.minutes = 2;
        other.language = "zh-Hant-TW".into();
        let updated = fixture.save_as(second, other.clone()).await.unwrap().0;
        assert_eq!(updated["revision"], 2);
        assert_eq!(fixture.save_as(second, other).await.unwrap().0, updated);
        assert_eq!(
            fixture.list().await["reminders"].as_array().unwrap().len(),
            2
        );
    }

    #[tokio::test]
    async fn sqlite_native_queue_replays_the_worker_timetable_and_public_destination() {
        replay_native_schedule(Kind::Stop).await;
    }

    #[tokio::test]
    async fn sqlite_native_queue_keeps_address_only_facility_destinations() {
        replay_native_schedule(Kind::Facility).await;
    }

    #[tokio::test]
    async fn sqlite_native_queue_can_validate_with_an_earlier_static_bundle() {
        let fixture = Fixture::new().await;
        let web_module = fixture.server.dist.join("home-nearby.js");
        let source = fs::read_to_string(&web_module).unwrap();
        let earlier = source.replace(
            "export function scheduledVisitAddress(",
            "function scheduledVisitAddress(",
        );
        assert_ne!(earlier, source);
        fs::write(web_module, earlier).unwrap();
        let result = fixture.save(fixture.data.job.clone()).await.unwrap();
        assert_eq!(result.0["pickup"], fixture.data.job.pickup);
    }

    async fn replay_native_schedule(kind: Kind) {
        let mut fixture = Fixture::new().await;
        let row = if kind == Kind::Facility {
            fixture.data.job.kind = "facility".into();
            &fixture.data.facility_snapshot["records"][0]
        } else {
            &fixture.data.snapshot["records"][0]
        };
        fixture.data.job.stop = row["id"].as_str().unwrap().into();
        let mut retired = fixture.data.job.clone();
        retired.stop = "removed-stop".into();
        let (status, error) = fixture.save(retired).await.unwrap_err();
        assert_eq!(
            (status, error.0["error"].as_str()),
            (Status::CONFLICT, Some("pickup_changed"))
        );

        let original = fixture.save(fixture.data.job.clone()).await.unwrap().0;
        assert_eq!(
            fixture.save(fixture.data.job.clone()).await.unwrap().0,
            original
        );
        let mut edit = fixture.data.job.clone();
        edit.request_id = fixture.data.job_id.clone();
        let (status, error) = fixture.save(edit.clone()).await.unwrap_err();
        assert_eq!(
            (status, error.0["error"].as_str()),
            (Status::CONFLICT, Some("reminder_changed"))
        );
        edit.revision = Some(1);
        assert_eq!(fixture.save(edit).await.unwrap().0["revision"], 2);

        let mut wrong_key = Fixture::headers();
        wrong_key.insert(
            "authorization",
            format!("Bearer {}", "b".repeat(64)).parse().unwrap(),
        );
        assert_eq!(
            list(
                State(fixture.server.clone()),
                Param(fixture.data.installation.clone()),
                wrong_key
            )
            .await
            .unwrap_err()
            .0,
            Status::UNAUTHORIZED
        );

        let mut sent = Vec::new();
        for week in &fixture.data.expected {
            let (due, attempts) = fixture.due();
            assert_eq!(due, week.pickup - fixture.data.job.minutes * 60);
            assert_eq!(attempts, 0);
            assert!(fixture
                .server
                .process_one(
                    &fixture.path,
                    || due,
                    |registration, message| {
                        assert_eq!(registration.token, "a".repeat(64));
                        assert_eq!(
                            message.occurrence,
                            format!("{}:{}", fixture.data.job_id, week.pickup)
                        );
                        assert_eq!(message.expires, week.pickup + 60);
                        let destination = Destination::from_url(&message.url).unwrap();
                        assert_eq!(
                            (destination.kind, destination.id.as_str()),
                            (kind, fixture.data.job.stop.as_str())
                        );
                        assert_eq!(destination.language.as_deref(), Some("en"));
                        assert_eq!(message.spot, row["addr"]);
                        sent.push(message);
                        std::future::ready(Ok(Delivery::Accepted))
                    }
                )
                .await
                .unwrap());
            assert_eq!(sent.len(), week.sends);
            assert_eq!(
                fixture.list().await["reminders"][0]["pickup"],
                week.next_pickup
            );
        }
        fixture.cancel().await;
        fixture.cancel().await;
        assert_eq!(fixture.list().await["reminders"], json!([]));
    }

    #[tokio::test]
    async fn sqlite_native_queue_bounds_retries_and_defends_token_rotation_and_cancellation() {
        let fixture = Fixture::new().await;
        let mut job = fixture.data.job.clone();
        job.weekly = false;
        assert_eq!(fixture.save(job.clone()).await.unwrap().0["weekly"], false);
        let (due, _) = fixture.due();
        let installed = &fixture;
        assert!(fixture
            .server
            .process_one(
                &fixture.path,
                || due,
                |registration, _| async move {
                    assert_eq!(registration.token, "a".repeat(64));
                    assert!(
                        claim(&installed.path, due).unwrap().is_none(),
                        "a second consumer cannot send the same claim"
                    );
                    installed.rotate('b').await;
                    Ok(Delivery::InvalidToken)
                }
            )
            .await
            .unwrap());
        assert_eq!(fixture.list().await["registered"], true);
        assert_eq!(fixture.due(), (due + 15, 1));

        fixture
            .server
            .process_one(
                &fixture.path,
                || due + 15,
                |registration, _| async move {
                    assert_eq!(registration.token, "b".repeat(64));
                    Ok(Delivery::InvalidToken)
                },
            )
            .await
            .unwrap();
        assert_eq!(fixture.list().await["registered"], false);
        fixture
            .server
            .process_one(
                &fixture.path,
                || due + 45,
                |_, _| async {
                    panic!("a missing token cannot dispatch");
                },
            )
            .await
            .unwrap();
        assert_eq!(fixture.due(), (due + 105, 3));

        fixture.rotate('c').await;
        fixture
            .server
            .process_one(
                &fixture.path,
                || due + 105,
                |registration, message| {
                    assert_eq!(registration.token, "c".repeat(64));
                    assert_eq!(
                        message.occurrence,
                        format!("{}:{}", fixture.data.job_id, job.pickup)
                    );
                    std::future::ready(Err(anyhow::anyhow!("simulated sender timeout")))
                },
            )
            .await
            .unwrap();
        assert_eq!(fixture.due(), (due + 225, 4));
        fixture
            .server
            .process_one(
                &fixture.path,
                || job.pickup + 60,
                |_, _| async {
                    panic!("an expired occurrence cannot dispatch");
                },
            )
            .await
            .unwrap();
        assert_eq!(fixture.list().await["reminders"], json!([]));

        job.request_id = fixture.data.job_id.clone();
        assert_eq!(fixture.save(job).await.unwrap().0["revision"], 1);
        let abandoned = claim(&fixture.path, due).unwrap().unwrap();
        assert!(claim(&fixture.path, due + CLAIM_SECONDS - 1)
            .unwrap()
            .is_none());
        let resumed = claim(&fixture.path, due + CLAIM_SECONDS).unwrap().unwrap();
        abandoned
            .finish(&fixture.path, Delivery::Accepted, None, due + CLAIM_SECONDS)
            .unwrap();
        assert_eq!(
            fixture.list().await["reminders"].as_array().unwrap().len(),
            1
        );
        fixture.cancel().await;
        resumed
            .finish(&fixture.path, Delivery::Retry, None, due + CLAIM_SECONDS)
            .unwrap();
        assert_eq!(fixture.list().await["reminders"], json!([]));
    }

    #[tokio::test]
    async fn axum_provider_subprocess_reports_configuration_and_authorization_failures() {
        let mut fixture = Fixture::new().await;
        // No provider configuration is passed to Node. Give the subprocess a
        // future expiration so this exercises transport discovery and decoding.
        let mut future = fixture.data.job.clone();
        future.pickup = now() + 600;
        let job = Job {
            id: fixture.data.job_id.clone(),
            area: future.area,
            kind: future.kind,
            stop: future.stop,
            pickup: future.pickup,
            minutes: future.minutes,
            weekly: future.weekly,
            language: future.language,
            revision: 1,
        };
        let registration = || Registration {
            platform: "apns".into(),
            token: "a".repeat(64),
        };
        let result = fixture
            .server
            .dispatch(registration(), job.message("Stop address".into()).unwrap())
            .await
            .unwrap();
        assert_eq!(result, Delivery::Unavailable);
        Arc::get_mut(&mut fixture.server).unwrap().credentials = json!({
            "NATIVE_APNS": json!({"environment":"sandbox", "team_id":"ABCDEFGHIJ",
              "key_id":"0123456789", "topic":"tw.elisewait.app", "private_key":"invalid-test-key"}).to_string(),
        });
        let result = fixture
            .server
            .dispatch(registration(), job.message("Stop address".into()).unwrap())
            .await
            .unwrap();
        assert_eq!(result, Delivery::Retry);
        let result: ProviderResult = serde_json::from_value(json!({
            "outcome": "retry", "reason": "rate-limited", "provider_body": "private token and address",
        }))
        .unwrap();
        assert_eq!(
            result.diagnostic("fcm"),
            Some(
                json!({"event":"native_push_delivery", "provider":"fcm", "outcome":"retry", "reason":"rate-limited"})
            )
        );
        assert!(result.diagnostic("private provider field").is_none());
    }

    #[test]
    fn native_validation_matches_worker_vectors() {
        #[derive(Deserialize)]
        struct Vector {
            now: i64,
            job: Request,
            status: u16,
        }
        let vectors: Vec<Vector> = serde_json::from_str(include_str!(
            "../../../tests/fixtures/native-reminders.json"
        ))
        .unwrap();
        for vector in vectors {
            assert_eq!(validate(&vector.job, vector.now).as_u16(), vector.status);
        }
    }
}

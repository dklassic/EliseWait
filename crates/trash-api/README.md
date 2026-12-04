# Collection API

Run from the repository root with `cargo run --locked -p trash-api`. The default listener is `127.0.0.1:8080`. If a built site is available in `dist/`, the server also serves it and reads its bundled snapshots. Otherwise it reads `data/snapshots/`. Set `TRASH_LISTEN`, `TRASH_DIST`, or `TRASH_SNAPSHOTS` to select another address, site, or snapshot directory. The snapshot directory must have its matching `catalog.json` and either the bundled `guide.json` or the authored area and calendar files alongside its parent directory's other data files.

## Queries

| GET | Parameters and result |
| --- | --- |
| `/api/stops` | List scheduled stops. Optional `area`, `district`, `stream` (garbage, recycling, food), and `day` (Monday = 1 through Sunday = 7). The alias `general` selects garbage. |
| `/api/facilities` | List places. Optional `area`, `district`, and `kind` (city_bin, venue_bin, clothing_bin, timed_facility). For clothing bins, `permit`, `addr` and `operator` identify the municipal listing. A bin awaiting coordinate review is included in address listings and excluded from geographic queries. |
| `/api/routes?area=new-taipei&id=207001` | Return the complete route's stop records in sequence. Read the `route_id` from a stop result. |
| `/api/calendars?area=taipei` | Return the reviewed calendar for any of the 22 area slugs, including district schedules, published materials, dated changes, events and source links. An unknown area returns HTTP 404. |
| `/api/sources` | Return the snapshot catalogue with titles, publishers, retrieval dates, licenses and attribution. Join against the `source_id` in each result. |

Both list endpoints accept area slugs from `data/areas.toml` and the publisher's district names in Traditional Chinese. Set `lat` and `lon` together to order by distance. `radius_m` optionally limits that geographic query. `limit` defaults to 50 and accepts 1–250. `offset` defaults to zero. Without coordinates, results are ordered by source ID and record ID. With coordinates, only geocoded places appear and each row carries a rounded `distance_m`. Equal distances use the same ID ordering.

Lists return `{"records":[...]}`. A route also returns `area` and `route_id`. The rows preserve the address, local time, weekday fields and notes published in the normalized snapshot. New Taipei and Tainan provide stop-specific stream weekdays. Keelung publishes recycling days at some stops. Yilan provides service weekdays and identifies recycling on some routes. A day-only query includes confirmed visits in `service_days`. Adding a material requires explicit evidence for that material. Tainan’s corrected records retain their source and original weekdays in `days_correction`. Taipei's published citywide weekdays are marked with `days_basis="city-calendar"` and `days_source_url`. Check the item rule for material-specific collection days and the calendar for holiday changes. Facility hours and stream exceptions are in the publisher's free text.

For example, `/api/stops?area=new-taipei&lat=25.1795&lon=121.6945&radius_m=1000&stream=recycling&day=1` finds nearby Monday recycling stops. `/api/facilities?area=taipei&kind=timed_facility` lists Taipei's timed collection sites.

## PostgreSQL and PostGIS

Use a PostgreSQL database with the PostGIS extension enabled. Set `TRASH_DATABASE_URL` to its PostgreSQL connection URL. The import user needs permission to create the `trash_guide` schema and maintain its tables. A serving user can have read-only access to those tables.

```sh
cargo run --locked -p trash-api --features postgis -- import
cargo run --locked -p trash-api --features postgis
```

Run the import again after publishing new snapshots. It replaces the geographic records and their source metadata in one transaction. Failed imports roll back, concurrent imports serialize, and readers retain the previous committed rows during an update. Nearby queries use an indexed WGS84 geography point. The browser connects directly to supported municipal publishers for vehicle observations.

## Homepage pickup notifications

Run one API instance continuously behind HTTPS (localhost works for development). Serve the built homepage and its relative `api/reminders` routes from the same origin. The sender uses a stable VAPID key and a SQLite queue. Supply a real operator contact and private persistent paths outside the web root. For example, from the project root:

```sh
mkdir -p -m 700 "$HOME/.elise-wait"
# Generate once. Keep this key across restarts and deployments.
openssl ecparam -name prime256v1 -genkey -noout -out "$HOME/.elise-wait/vapid.pem"
export TRASH_VAPID_KEY="$HOME/.elise-wait/vapid.pem"
export TRASH_VAPID_SUBJECT="mailto:operator@example.org"
export TRASH_REMINDER_DB="$HOME/.elise-wait/reminders.sqlite3"
cargo run --locked -p trash-api
```

One-time reminders expire after their selected pickup. A weekly reminder retains the browser subscription, area, stop ID, local pickup time, lead time and language in SQLite until cancellation or subscription expiry. Run Node.js 22.7+ (Node 24 is used in CI) on the API host for weekly reminders, and point `TRASH_DIST` at the built site. The server checks the same bundled stop or facility timetable and calendar rules as the homepage when saving a series and before each delivery. A changed or suspended visit at the selected time skips that week. A later confirmed week resumes automatically. The worker advances missed weeks after a restart. The browser can change or cancel the reminder before it is due. An iPhone or iPad user should add the site to the Home Screen and enable notifications from there. A static-only deployment needs a running sender to provide these routes.

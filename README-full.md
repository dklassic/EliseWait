# 愛麗絲，小等一下！ · Elise, Wait!

See what is scheduled for collection today where you live in Taiwan. From the home page, check the next two months in a day-by-day collection list, open the sorting guide, track a garbage truck, find a public litter bin, or arrange pickup for bulky household waste. The guide works in Taiwan Traditional Chinese and English. You can search in either language regardless of the interface language.

## Run locally

Install Rust through rustup, Python 3.11 or later, Node.js 24, and the matching WebAssembly binding generator. Node runs the same township boundary checks during data validation that the browser uses for location lookup. Run these commands from the root of the `EliseWait` repository.

```sh
cargo install --locked wasm-bindgen-cli --version "$(python3 scripts/wasm-bindgen-version.py)"
./scripts/build-web.sh
cargo run --locked -p trash-api
```

Open [the local guide](http://127.0.0.1:8080/). The toolchain file pins Rust and its browser target. The build uses the checked-in municipal snapshots. The resulting `dist/` also works on a static HTTPS host, including a project subdirectory. A service worker caches the search, rules, and interface after the first successful online load. Maps require online tiles. Previously opened geographic snapshots can be used offline.

The native iPhone, iPad and Android build commands, edition publication and operator release checks are in the native runbook. [Native build and release](docs/native-release.md)

## Deploy from GitHub to Cloudflare

The GitHub Actions workflow publishes the tested site and reminder API together on Workers Free. A SQLite-backed Durable Object holds each reminder and schedules its next alarm. The sender checks weekly pickups against stop data built from the same release. The hosted Worker serves the web app and its reminder API; the optional Rust geographic API is available with the local/server deployment.

1. In Cloudflare **Workers & Pages**, register a `workers.dev` subdomain for your account. Copy the account ID and create an API token using **Edit Cloudflare Workers**, scoped to this account. [Cloudflare CI credentials](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
2. Create an empty GitHub repository and enable Actions. Under **Settings → Environments**, create `production`. Add environment secrets named `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `VAPID`. The workflow also accepts repository Actions secrets with those names if your plan uses repository-level secrets.
3. For a first deployment, generate the VAPID JSON once on your computer with Node 24. Use your operator email in the command below. Save the file outside the repository, keep a private backup, and use the entire JSON as the value of `VAPID` for every release. If you already have a deployed Worker, reuse its existing keys.

   ```sh
   (umask 077; set -C; node cloudflare/generate-vapid.mjs mailto:you@example.com > ~/elise-wait-vapid.json)
   gh secret set VAPID --repo OWNER/REPO --env production < ~/elise-wait-vapid.json
   ```

4. Push `main` to the empty repository. Pull requests run tests and a Wrangler dry run. A successful push to `main` deploys the verified assets, provisions the reminder namespace, and checks the public homepage and push key. Open the URL in the **Validate Elise, Wait! → deploy** job summary. To retry after correcting a secret, rerun the failed job or run the workflow manually on `main`.
5. On the live site, save a home point, allow notifications, schedule a reminder and close the page. Confirm delivery on your phone, then try updating and cancelling a weekly reminder. On iOS, open the installed Home Screen app to enable push. A changed pickup schedule takes effect when the updated data is merged and deployed.

For a local release check, run `npm ci`, `npm run build:cloudflare`, and `npm run test:cloudflare` after installing the Rust build prerequisites above. The Worker tests generate disposable keys and use a local push receiver. Production uses the stable key from the GitHub secret.

## Try the guide

On your first visit, the dashboard shows Taipei. Select the map pin or place name in the top bar to open location settings. Choose your city or county and an optional district, or use **使用目前位置 / Use my location** to find your municipality on the device. After you save, the top bar shows your selection and your browser remembers it. A shared link can show another municipality for that visit. [Administrative boundary data](data/location/README.md)

- The home page uses the current date in Taiwan. In Taipei it shows the day's recycling categories and any recorded service changes. In New Taipei, select a district to see which materials appear on at least one stop's timetable, then open the truck map for your stop. Areas without a verified schedule link to the local authority.
- Choose **設定住家位置 / Set home location** on the dashboard. Search for a Taiwanese address, street, or landmark, select a result, and check the pin before saving. Online searches send the text you submit to Photon. Matching collection stops can also appear from locally available municipal data. You can also enter coordinates, use your current position, or drag the map or pin onto your home. Today’s collection overview shows the daily materials alongside the next pickup time, countdown and stop address. It features one pickup and lists up to three more under **其他站點 / Other stops**. Upcoming pickups at saved stops get the first slots in time order. With a home pin, the search for other stops starts within 50 metres and expands as needed. Both homepage lists show unsaved stops in other municipalities only within 400 metres of home. The daily collection status follows the timetable for your selected municipality and district. Without a pin, the remaining slots use the selected district or municipality’s timetable. The full list starts with a radius that includes the nearby preview, with a minimum of 100 metres. Farther saved stops and stops without a map location remain available in a separate group. You can hide past pickups, sort by distance from home, and adjust the search radius. Pickups with a scheduled window stay visible through its end time. Walking times use straight-line distance at 80 metres per minute from your current position when requested, or from home. Select an address for walking directions. You can change or remove your saved point on this device.
- Open **收運日程 / Agenda** for a scrollable two-month list beginning today in Taiwan. Each day shows its materials and service changes. Jump to a month or follow the links for that day’s sources and eligible stops. Choose a district or township where local schedules differ. In Taoyuan District, downtown stops list recycling on Monday, Tuesday, Thursday, Friday and Saturday. Fuxing has separate mountain routes.
- Open **大型廢棄物 / Bulky waste pickup** to see who handles a sofa or mattress, what to prepare, and when and where to put it out. Select a district or township for local phone numbers and exceptions. Each city or county entry identifies the verified online, phone and counter services, with links to the official evidence. [Municipal pickup guides](data/bulky) · [Bulky waste source survey](docs/bulky-waste.md)
- Search for `芭樂`, `菝仔`, `pua̍t-á`, `拔辣` or Hakka `朳仔`. Each finds **芭樂 / Guava** in either interface language. Romanized input also accepts plain letters and tone numbers such as `puat8-a2`. [Taiwanese and Hakka lookup](docs/item-search.md#taiwanese-and-hakka-lookup)
- Search for `寶特貧` or `ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ`. The guide suggests **寶特瓶 / PET bottle**. Search for `臉棚` or `ㄌㄧㄢˇ ㄆㄥˊ` and it suggests **臉盆 / Plastic washbasin**. The symmetric ㄣ/ㄥ rule preserves the initial and medial, including ㄧ. An exact name or alias outranks a phonetic suggestion. Choose a result to read the local instructions. [Editable phonetic pairs](data/search/zhuyin.toml)
- Select **筍殼 / Bamboo shoot husks** in Taipei, then switch to New Taipei. The same item changes from food scraps to general waste. Each result shows the item name and disposal method in the selected language. Open the item for pickup days and the next verified date. The first pickup link opens the next verified date with the item’s material and weekdays selected. **Check a different day** keeps the original date available. If the date is uncertain, use the stop timetable. Booked items identify the reservation step. Items such as clothing ask about condition before showing instructions. [Taipei rules](data/rules/taipei.toml) · [New Taipei rules](data/rules/new-taipei.toml)
- Open **設定提醒 / Set reminder** on Home or a dated pickup. Choose a day in the seven-day collection schedule, then a pickup time. Choose a one-time reminder or repeat on that weekday. Set the lead time with the + and − buttons, type whole minutes, or choose 5, 10, 15 or 30 minutes. Check the reminder date and time in Taiwan, then choose **設定提醒通知 / Set reminder**. After saving, check the stop and alert time. You can edit or cancel the reminder at the stop. A one-time reminder can be scheduled up to seven days ahead. Open the **收運提醒 / Pickup reminders** bell on the homepage to see or cancel any one-time, weekly, or in-page truck tracker reminder saved in this browser. Weekly reminders skip weeks without a confirmed pickup. Background delivery uses the [Cloudflare deployment](#deploy-from-github-to-cloudflare) or the [self-hosted push sender](crates/trash-api/README.md#homepage-pickup-notifications).
- In **Places**, choose a place type, then search by address or route. For pickups, choose a date and open **Filters** for district, material and saved stops. Use **List** and **Show map** to switch between results and the map. Zoom into a numbered group and select a vehicle for its plate, route and last GPS time, or a scheduled stop for its timetable, route, save and reminder controls. Choose **Alert in this tab** for a foreground reminder that stays active while you track the pickup. Keep the tab visible to receive it. The calendar uses Taiwan time. Published date exceptions suppress the regular timetable and reminders for the affected date. [Calendar and municipal notices](data/calendars/taipei.toml)
- In Taipei's public-bin view, browse either inventory, sort by a point on the map or your device location, and get walking directions. Addresses, facility names and publisher notes retain their original Chinese. Taipei’s timed household drop-offs have a separate place type. [Taipei's bin inventory](https://data.taipei/dataset/detail?id=a835f3ba-7f50-4b0d-91a6-9df128632d1c)
- Open **舊衣回收箱 / Clothing bins** to search listings in all 22 cities and counties by district, street, landmark, operator or permit. Use your location or tap the map to sort mapped sites by straight-line distance. Address-only listings remain searchable. Each municipal directory states its coverage, with access hours and brand restrictions on individual listings where relevant. [Coverage and sources](docs/clothing-bin-survey.md)

## Coverage

All 22 cities and counties share one searchable item list. Municipal directories contribute names alongside the original 246 household entries. Changing cities keeps the item and applies the selected municipality’s sorting rules to its tags. An explicit local instruction can change the classification or the receiving service. The item card links to the relevant authority when the guidance leaves the handoff open. [Municipal sorting guides](data/sorting-guides) · [Shared item directory sources](docs/municipal-item-directories.md)

New Taipei contributes names from its 970 published recycling entries. Its bilingual instructions appear on New Taipei item cards. Across Taiwan, item cards also show matching photo examples from municipal sorting directories. Each example identifies the publisher and links to the original photo or illustrated guide. For example, the city classifies an LED desk lamp as nonrecyclable and asks residents to give it to the recycling truck for separate collection. Residents can look up the same lamp in other cities and see the guidance for the selected city. [New Taipei item catalog](docs/new-taipei-recycling-catalog-plan.md)

| Area | Integrated coverage |
| --- | --- |
| Taipei | 4,012 scheduled stop visits, 633 city-managed pedestrian-bin records, 130 venue-managed records, and 30 timed household drop-offs. |
| New Taipei | 26,521 scheduled stop visits with stream-specific weekdays. 25 garbage routes across six districts support live positions and stop-order progress when current reports match the reviewed service pattern. [Route list and observations](docs/new-taipei-route-review.md) |
| Hsinchu City | 3,406 scheduled visits, including 1,094 with approximate house-number locations across the city’s three districts. The timetable also covers route-specific recycling groups and Sunday fixed-point collection. [City address register](https://data.gov.tw/dataset/157547) |
| Tainan, Taichung and Kaohsiung | The verified hosted origin and loopback can read municipal GPS. Kaohsiung has 13,979 visits across 34 districts, including the nine-stop Gushan pilot with city arrival windows. Tainan has a ten-visit morning garbage run with a published plate assignment. Taichung has 38,268 pickup windows, including 27,477 with house-number pins. A fresh sighting can appear when the scheduled garbage truck uniquely matches the selected place and time. [Live progress and arrival at a selected stop](docs/municipal-feed-access.md#live-progress-and-arrival-at-a-selected-stop) |
| Tainan, Keelung and Yilan | 14,190, 1,868 and 3,008 mapped stop visits, respectively. Choose “All dates” to browse even when the publisher omits material weekdays. |
| All 22 cities and counties | Selected-stop previews cover 109,431 scheduled visits. Fourteen jurisdictions include selected Ministry routes. [Rollout and coverage by area](docs/truck-arrival-plan.md) · Sourced household collection calendars and municipal sorting guidance. A named route or stop is identified when published days apply only there. Conflicting or missing days are marked unverified. |

[Municipal schedule survey and gaps](docs/collection-calendar-survey.md) · [Editable calendars](data/calendars)

The browser requests vehicle GPS only while the truck page is visible and online. A last observed position carries its municipal timestamp. Stale fixes are labeled in the list and excluded from the current-position map. The browser keeps observations in memory. New Taipei and Chiayi City each share one on-demand municipal download across viewers per five-minute interval. The server can recover that publication if it restarts during the interval. The other three supported city feeds load directly from their publishers. The Rust server supplies geographic searches and schedules. [Municipal access survey](docs/municipal-feed-access.md) · [Browser GPS policy and source permissions](data/sources.toml) · [API and optional PostGIS setup](crates/trash-api/README.md)

Taipei, Taoyuan, Taichung and Changhua supply complete public directories. Other sources include material tables, downloadable guides and local notices. Changhua can ask for a township before choosing the receiving truck. [Directory coverage and sources](docs/municipal-item-directories.md)

## Maintain the data

**資料來源與授權 / Sources & licenses** lets readers find official evidence by municipality, topic, title or URL. Each entry distinguishes the publisher’s revision date, when the guide last adopted or changed the information and when it last checked the source. For example, New Taipei published its classification table on 2019-12-18 and revised it on 2026-07-28. Pages without a verifiable revision date display “Unconfirmed”. [Editable source records](data/source-records.toml) · [New Taipei classification table](https://recycle.ntpc.gov.tw/Article/Index/category15)

The original curated items have individual TOML files with stable IDs, Chinese and English names, aliases and common misspellings. Directory-derived items keep stable IDs in the shared identity history. Reviewed Taiwanese and Hakka terms work across all municipalities. The browser and validator use the same Rust search engine. [Contribution guide](CONTRIBUTING.md) · [PET bottle entry](data/items/pet-bottle.toml) · [Language sources](docs/item-search.md)

```sh
cargo test --workspace --locked
cargo run --locked -p trash-data -- validate
cargo run --locked -p trash-data -- build-index target/search-index.json
python3.12 -m venv target/weekly-python
target/weekly-python/bin/pip install -r scripts/weekly-requirements.txt
target/weekly-python/bin/python scripts/weekly_update.py
```

The weekly workflow runs Monday at **17:17 Asia/Taipei**, during municipal collection hours. It checks the registered municipal snapshots, six live truck feeds, bulky-booking contacts, reusable clothing sources, published Penghu and Kaohsiung district timetables, public notices, government catalogue editions, township boundaries, municipal address registers and offline pronunciation tables. It reconciles shared identities after refreshing municipal sources and includes local exceptions and regional-language coverage in the report. Successful data changes go to a review PR. The job retains the last accepted edition when a source fails and lists conflicts and expiring reviews in the report. The live feed checks store aggregate diagnostics. Read the source-by-source results in the `municipal-health` artifact or `target/weekly-report.json` after a local run. [Weekly workflow](.github/workflows/weekly.yml) · [Source coverage and publication](docs/implementation.md#weekly-refresh-and-publication)

The project license for original code and community entries is undecided. Imported data and vendored software retain their respective terms. The sources screen credits the municipal publishers, CNS11643, Leaflet, and OpenStreetMap.

## Research and design

[Compare current screens across platforms](docs/design-audit/implemented.html) · [Functional design checks](docs/design-verification.md)

The municipal data survey identifies sources for truck schedules, public bins, and disposal rules. The search guide explains how the bilingual index ranks names, aliases, and phonetic suggestions. [Municipal data survey](docs/survey.md) · [Search behavior and release checks](docs/item-search.md) · [Implementation design](docs/implementation.md)

# Municipal truck data access

Reviewed on 3 December 2026. For New Taipei, show scheduled stops in the app and open the city’s live tracker for vehicle positions. The city supports machine access to its open data. Reading GPS from this app’s browser origin is a separate requirement. [New Taipei’s integration FAQ](https://data.ntpc.gov.tw/faq/c0e463c5-f153-4608-b32c-7a8077a7c58a) · [Official live tracker](https://crd-rubbish.epd.ntpc.gov.tw/dispPageBox/Ntpcepd/NtpMP.aspx?ddsPageID=MAP)

## New Taipei GPS

| Question | Evidence and decision |
| --- | --- |
| What does the city publish? | The Environmental Protection Department reports on-duty vehicles with route ID, plate, GPS time, address, coordinates and district. A successful empty result is possible. Poor 4G reception can delay a fix. Reuse is free under Taiwan’s Open Government Data License 1.0 with attribution. [City dataset](https://data.ntpc.gov.tw/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6) · [License](https://data.gov.tw/license) |
| Which interfaces are documented? | The agency’s OpenAPI 3.1 specification lists GET operations for JSON, CSV and XML, with zero-based pages and a default of 100 rows per page. It declares no API-key requirement for these operations. The developer guide also documents full CSV and zipped CSV downloads. The national catalog links the full CSV. [Agency OpenAPI specification](https://data.ntpc.gov.tw/api/v1/openapi/units/1220000) · [Developer guide](https://data.ntpc.gov.tw/applications) · [Full CSV](https://data.ntpc.gov.tw/api/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6/csv/file) |
| What traffic does the city allow? | The city explicitly welcomes app integrations. The GPS catalog lists a two-minute publication interval and the developer guide says three minutes. Neither specifies a numeric requests-per-client quota. The guide asks developers to contact the platform for large, frequent integrations. [Integration FAQ](https://data.ntpc.gov.tw/faq/c0e463c5-f153-4608-b32c-7a8077a7c58a) · [GPS catalog](https://data.gov.tw/dataset/122972) · [Developer guide](https://data.ntpc.gov.tw/applications) |
| What did the app verify? | The full CSV failed a credentialless cross-origin Chrome read. At 12:31 Taipei time on 3 December, Chrome also requested the documented JSON endpoint with `page=0&size=100` from `http://127.0.0.1:8080`. The server returned HTTP 200 and HTML without `Access-Control-Allow-Origin`. Chrome reported `MissingAllowOriginHeader`. The weekly file health check could retrieve CSV. The evidence identifies an origin-access failure. A numerical rate limit remains unknown. [Agency OpenAPI specification](https://data.ntpc.gov.tw/api/v1/openapi/units/1220000) · [CSV test and health-check configuration](../data/sources.toml) |
| How could the app enable live access? | Ask the platform which documented endpoint supports the deployment origin, whether it can grant that origin access, and what aggregate request volume it supports. Supply estimated simultaneous viewers and a proposed foreground interval of at least three minutes. This interval is a project proposal. The department lists (02) 2953-2111 ext. 4056 for dataset questions. Record the agreed conditions and verify a credentialless read from the actual origin before enabling GPS. [Platform contact form](https://data.ntpc.gov.tw/contact-us) · [Department contact](https://data.ntpc.gov.tw/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6) |

The app’s weekly health check publishes diagnostics. For offline use, New Taipei’s separate daily schedule gives each stop’s planned time, coordinates and weekdays for general waste, recycling and food scraps. The checked-in snapshot contains 26,521 stop visits. [City route dataset](https://data.ntpc.gov.tw/datasets/edc3ad26-8ae7-4916-a00b-bc6048d19bf8) · [Snapshot catalog](../data/snapshots/catalog.json)

## Reducing requests where a browser feed is supported

| Situation | Approach |
| --- | --- |
| Many people view the same fleet | Estimate aggregate traffic before asking for access. For example, 300 open foreground viewers, each making one request every three minutes, average 100 requests per minute before retries or pagination. Give the operator that estimate and the intended web origin. |
| The app has already fetched a fleet response | Share it between the map, search, and list. Panning, zooming and opening markers work locally. The existing browser poller pauses when the truck page is hidden and backs off after failures. As a further reduction, same-origin tabs could elect one polling tab and share fresh reports locally. [Current poller](../crates/trash-web/static/gps.js) |
| A provider limits the number of rows in a response | Use documented pagination when the full fleet is required. Each page costs a request. If the provider offers a documented district or route filter, request just the resident’s selected area. Confirm which parameters the specific GPS dataset accepts. [New Taipei developer guide](https://data.ntpc.gov.tw/applications) |
| The provider returns HTTP 429 | Respect the publisher’s retry interval when the browser can read it. Keep the most recent observation time visible and offer the timetable while waiting. An origin rejection happens before page JavaScript can read the response or its retry headers. [HTTP 429](https://www.rfc-editor.org/rfc/rfc6585#section-4) |

## Tainan GPS

The city publishes a credentialless JSON endpoint for vehicle positions. On 3 December at 14:15 Taiwan time, a Chrome browser on loopback read 97 observations, including a current fix. The app polls from the visible truck page at a five-minute interval. The publisher lists irregular updates. Hosted origins require a separate check. [City GPS catalogue](https://data.tainan.gov.tw/DataSet/Detail/de3c0118-9334-476a-bf3e-b64b107765d8) · [Browser configuration](../data/sources.toml)

## Offline schedules

| Area | What a resident can look up from a downloaded timetable |
| --- | --- |
| Taipei | The app includes collection stops, scheduled time windows and routes. [Taipei route dataset](https://data.taipei/dataset/detail?id=6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae) |
| Yilan County | The app maps 3,008 visits with local times and weekdays. A route explicitly labeled for recycling can be filtered by material. An ordinary visit with no material label appears under all streams. [Yilan stop dataset](https://data.gov.tw/dataset/128901) |
| Tainan | The app maps 14,190 timed stops across 36 districts, with garbage and recycling days. The Longci calendar links its separately published route policy. [City stop release](https://data.tainan.gov.tw/DataSet/Detail/57aaa860-bb03-43c2-a797-73971d6cc73d) |
| Keelung | The app maps 1,868 stops. The source specifies recycling days at 1,030. The remaining stops can be browsed without a date filter. [Keelung stop release](https://data.gov.tw/dataset/128678) |
| Taichung | The local agenda includes weekday summaries from street-stop timetables. The CSV and JSON list scheduled windows and collection addresses. The published schema omits coordinates. [Taichung collection points](https://data.gov.tw/dataset/84004) |
| Kaohsiung | Start with a named district. For example, Qianjin publishes stop locations, times, recycling days and coordinates as CSV and JSON. Scope coverage to each reviewed district. [Qianjin route dataset](https://data.gov.tw/dataset/107033) |

Where a local timetable is pending, residents can also search the Ministry of Environment’s route directory by county or city and township or district. [National route directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE)

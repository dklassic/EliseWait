# Elise, Wait! on larger screens

15 December 2026 · [Compare 11 screens before and after](design-audit/large-screens.html) · [Earlier functional design review](design-verification.md)

The most useful extra space is next to the decision at hand. Someone choosing a pickup needs the stop list and geography together. Someone sorting an unfamiliar item needs a way to try another match without starting the search again.

## What changed

| Task | What got in the way | What a wider window now shows |
| --- | --- | --- |
| [Plan from Home](design-audit/large-screens.html#tablet-home) | A saved pickup occupied most of the view. Looking ahead meant leaving Home. | Web and Android pair the pickup with today’s materials and links to upcoming days. Apple shows today’s guidance and nearby alternatives. The first visit still puts location setup before a timetable example. |
| [Sort an item](design-audit/large-screens.html#guide) | The web answer hid other matches. Tablet layouts could start with an empty detail pane. | Search and filters stay beside the local sorting questions or selected item. The current result is marked, so another match is a single selection away. |
| [Compare dates](design-audit/large-screens.html#days) | Much of the desktop viewport went to headings and a single line of dates. | The web agenda fits one to four dates per row, in chronological order. The native apps put the selected date’s materials and actions alongside the dates. |
| [Find a stop](design-audit/large-screens.html#places) | Web timetables started closed below the map. Native detail panes needed a selection before they were useful. | On the web, the map stays alongside the list. A mapped stop, drop-off or bin can be located from its row. On Apple and Android, the second pane makes filters, results or the selected place immediately useful. |
| [Compare nearby pickups](design-audit/large-screens.html#nearby) | Scrolling removed the controls from view. A long list used only part of the available space. | The web list keeps distance and sorting controls accessible. Wider windows fit two columns of visits. Reminder fields stay with the chosen visit. |

The original colors, typography and material labels remain. The primary change is which information stays on screen together. In the final English Taipei capture at **1366 × 768**, the first view of Agenda fits **six complete dates, up from two**. Three more dates are partly visible. The first date starts at 340 px from the top, previously 477 px.

## Resizing and folding

- **Web and installed web app.** The main task can split when its content area has at least 42 rem. Increasing text size reduces the number of columns that fit. The calendar and nearby results use their own available widths. A phone still opens Places with the map first and a list shortcut. Folding keeps a list open if someone is using it.
- **Android.** The app measures the window and font scale. A side navigation rail appears when it leaves room for content. A separating vertical fold sets the pane edges. The rail moves out of the way. If there is too little space on one side, or the fold is horizontal, the app uses the larger unobstructed region.
- **Apple.** The available tab width and Dynamic Type size determine whether to show two panes. A narrow window or accessibility text size uses one column. Search, date and place selections belong to the screen across these changes.

## Verification

Use a local release with Taipei City, Xinyi District and the test pin `25.033964, 121.564472`. The web comparisons use 15 December 2026 in Taiwan. Native screenshots use the device clock, so countdowns and time-sensitive actions can differ.

| Check | Coverage |
| --- | --- |
| Web layout | 160 checks across ten views in English and Traditional Chinese. Widths from 320 to 1366 CSS pixels at normal, 150% or 200% text. Checked page width and visible controls for overflow. Also inspected 1440 px desktop captures. |
| Web fold | In Chromium device emulation, a 760 × 780 viewport with a 24 px off-center vertical hinge kept primary controls and panes clear on Home, Guide, Places, public bins, Agenda and the expanded nearby list. A separate phone-to-desktop journey checks keyboard focus, the open answer, selected visit, bin popup and date links. |
| Android | API 35 emulator with compact, unfolded and tablet widths. A simulated off-center AndroidX folding feature checks the pane and navigation bounds. The resizing journey follows the same newspaper pickup through 432 dp, portrait tablet and landscape tablet widths. |
| Apple | 11-inch iPad, iPhone Duo and iPhone 17 Pro simulators. The comparison includes both tablet and open Duo layouts. |

To repeat the web checks from the project root, run `npm run build:cloudflare` and then `node --test tests/{agenda-layout,wide-layout,functional-design,unlisted-item}-browser.test.mjs tests/municipal-verdicts.test.mjs`. Native coverage lives in [Android’s adaptive layout tests](../apps/android/app/src/androidTest/java/tw/elisewait/app/AdaptiveLayoutTest.kt) and [Apple’s journey tests](../apps/ios/UITests/HomeJourneyTests.swift).

The local web release passed 232 browser and logic tests plus 24 Cloudflare checks.

All 39 Android tests passed together. A shared December 25 link opened that date on three consecutive cold launches and kept the date when switching to Places. The recreation check covers a partly edited timed drop-off reminder. It verifies that the date, 18:00 opening, 17-minute lead and weekly repeat survive the activity restarting.

The Apple checks passed for changing orientation with an active search, date or map pin, opening All dates and returning to the filtered list. The Guide and Places accessibility journeys also passed on iPhone and iPad at the largest text setting.

**iPad accessibility.** At the largest text setting, the optional Dynamic Type audit flags the five native tab labels. A separate SwiftUI app containing the same five system tabs over blank pages produced the same five warnings. The app keeps the native tabs. On iPhone, the extra clipping and Dynamic Type checks passed.

**Limits.** The fold and tablet checks used emulators and simulators. A browser must expose viewport segments for the page to reserve a physical hinge gap. Some captures deliberately use the offline map fallback. They demonstrate locally stored locations and timetable interaction. They cannot verify live vehicle arrivals, hardware posture sensors or map tile availability.

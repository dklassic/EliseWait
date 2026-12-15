# Elise, Wait! · Cross-platform design checks

15 December 2026 · Local web and PWA build, Apple simulators and Android emulator

[Large screen review](large-screen-design.md) · [Compare the implemented screens](design-audit/implemented.html) · [Read the original audit](functional-design-audit.md)

The same Xinyi test pin produced **21:15–21:19, 244 m from home, about a four-minute walk** on the web, iPhone, iPad and Android. Each showed an **800 m** link to the expanded list. The clock and connection state differed between captures.

To reproduce the comparison, use Taipei City, Xinyi District and coordinates `25.033964, 121.564472` on Tuesday, December 15, 2026 at 16:05 Taiwan time. Open the full list and check that the featured pickup is still first and appears once.

## What changed

| Journey | Result |
| --- | --- |
| First visit | [Today’s materials and location setup](design-audit/implemented.html#first) come before municipal examples. Residents can browse by district without granting location access. Service changes and missing data take priority. |
| Known home or stop | [Home](design-audit/implemented.html#home) keeps the scheduled time, address, walking estimate and materials together. The main action is a reminder for a pickup more than 30 minutes away. Tracking or walking directions get priority near the pickup. [Wide screens](design-audit/implemented.html#wide) pair the next stop with the day’s materials. |
| Expanded list | [Web](design-audit/implemented/full.png) and [Android](design-audit/implemented/phone-expanded.png) show filters above the visits. The initial distance covers the local preview. Farther favorites remain identifiable without widening the search for every other stop. |
| Location and language | A shared pickup does not replace the saved locality. [Android after tracking](design-audit/implemented/phone-after-track.png) keeps Xinyi. The location editor uses a draft until Save home. Web Places retains the search, material, date, saved-only state, expanded stop, selected marker and map position across language changes. |
| Sorting guide | On Tuesday December 15, [Newspaper](design-audit/implemented.html#item) gives preparation instructions and leads to Friday December 18. The original date and official exceptions remain accessible. The [resulting search](design-audit/implemented.html#places) identifies the weekday restriction. Changing material clears it. |
| Places and live reports | Place type, search and date come first. Web opens with a map and a list shortcut. Native apps open with a list and map control. [All dates on iPhone](design-audit/implemented/phone-all-dates-detail.png) opens a dated detail. Changing a filter can no longer leave an excluded stop selected in Android’s wide view. Tapping a vehicle shows its report. |
| Alerts | The web [in-page alert](design-audit/implemented/alert.png) stays active through [tracking](design-audit/implemented/tracking.png). The alert time and cancellation action appear at the stop. Keep the tab visible for foreground delivery. Device push has a separate editor. |
| Reminder editor | [After saving](design-audit/implemented/pad-reminder-confirmed.png), the stop and time appear with Edit and Cancel. A one-time pickup outside the seven-day window shows when scheduling opens. Both native reminder servers reject identical jobs for one installation and allow retries of the same request. |

## Verification

- The release build validated 61 sources, 47 snapshots and 2,288 dictionary entries. All 228 Node tests passed, including offline reopening and the [cross-screen regression](../tests/functional-design-acceptance.mjs). The language test preserved 400 results for 中山 before narrowing to a saved stop. The [foreground alert check](../tests/tracker-alerts-acceptance.mjs) used a simulated clock in both languages.
- Chrome layout checks covered 13 views in English and Traditional Chinese at 320 × 568, 390 × 844, 768 × 1024 and 1366 × 768. No horizontal page overflow was found in the 104 cases. At 390 × 844 the top of Set home moved from 792 to 408 CSS pixels and Places search moved from 959 to 276.
- The Rust workspace passed 75 tests. The mobile contract suite also passed all seven tests that require built release data. All 28 WebAssembly tests and 24 local Worker tests passed. The two native reminder implementations share the [request fixture](../tests/fixtures/native-reminders.json).
- Android passed 33 instrumentation cases on an offline API 35 emulator. The checks covered compact and wide views, rotation, activity recreation, locality, map selection, dated handoffs, filters, reminders and restoration of the expanded list.
- Apple passed 27 unit tests. Separate iPhone and iPad runs checked Home, tracking, location editing, dated pickup details, material changes, a district-specific sofa booking, and accessibility. A local test server exercised saving, editing and cancelling a reminder.

### iPhone text layout

All eight accessibility tests passed on iPhone 17 Pro simulators running iOS 27.2, with zero skips. We tested Guide and Places in English and Traditional Chinese at both standard and maximum system text sizes. Each run checked descriptions, hit regions, traits, Dynamic Type and text clipping on the list and detail screens. The [iPhone CI workflow](../.github/workflows/native-ci.yml) now enables these checks at both sizes.

Xcode flagged the timetable timestamp when growing stop rows pushed it past the bottom edge during a text-size change. The result count and timestamp now share a wrapping row above the first stop. Compare [standard text](design-audit/implemented/apple-standard-results.png) and [maximum text](design-audit/implemented/apple-large-controls.png). The [search prompt](design-audit/implemented/apple-large-search.png) shortens to “Search” at accessibility sizes while keeping its full spoken label.

The Traditional Chinese Guide also expands dotted weekday lists in the accessibility label. For example, VoiceOver receives “每週一、週二、週四、週五、週六” for Taipei’s “每周1.2.4.5.6”. The visible municipal text is unchanged.

## Repeat the focused checks

With the release data built, run the browser checks and shared native contracts from the project root. The [native runbook](native-release.md#local-setup) covers the simulator and emulator setup.

```sh
node --test tests/functional-design-browser.test.mjs tests/tracker-alerts-browser.test.mjs
./scripts/check-native-contracts.sh
```

## Limits

These checks used local municipal data, fixture schedules, simulated vehicle reports and test delivery endpoints. Map tiles were intentionally blocked in Chrome. The pass did not exercise a physical device, a Home Screen installation on iOS, live location feeds or production notification delivery. No build was published.

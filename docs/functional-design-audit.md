# Elise, Wait! · Functional design audit

15 December 2026 · Web and PWA, iPhone, iPad, Android phones and larger screens

**This audit records the original behavior.** [Review the fixes and tests](design-verification.md) or [compare updated screens](design-audit/implemented.html).

**Preserve the resident’s choices between screens.** A resident who finds a pickup should be able to track it, set one reminder, and come back to the same location. These transitions account for the most consequential failures. Keep the existing dark green, warm surfaces and labeled material icons. Give the next pickup and its location more space than the page title and shortcuts.

[Compare three original screens with proposed layouts](design-audit/comparison.html) · [See Android and iPhone evidence](design-audit/native-examples.png)

## Fix order

| Priority | What goes wrong | Affected ports | Evidence |
| --- | --- | --- | --- |
| 1 | Opening a pickup changes the saved district | Android | Reproduced on Pixel 6 emulator |
| 2 | Tracking a pickup stops its in-page reminder | Web and PWA | Reproduced in Chrome with a simulated clock |
| 3 | Saving again can schedule an identical notification | iPhone, iPad, Android | Editor code and mocked Worker delivery |
| 4 | A stop loses its timetable when opened from All dates | iPhone, iPad | Reproduced on iPhone, shared iPad code |
| 5 | A hidden weekday or invalid date can hide valid stops and bins | iPhone, iPad, Android | Native library and screen code |
| 6 | Switching languages changes which pickups are shown | Web and PWA | Reproduced in Chrome |
| 7 | The first pickup action opens a day with zero matches | All | Browser, native library and screen code |
| 8 | Expanding a nearby pickup list can hide the featured stop | All | Browser and native screen code |

The first six can silently change a result, preference or alert. The last two make residents repeat a choice the app can infer from the preceding screen.

## 1. Preserve location when opening a stop

**Android.** With Taipei City → Xinyi selected and no home pin, Home showed a 17:00–17:10 Xinyi pickup. After **Track this pickup → Home**, it showed a 06:00–23:00 Beitou drop-off. Both the current district and Taipei’s saved district were empty. See the [first two Android screens](design-audit/native-examples.png).

The [Home action](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L1152) passes no district. [Opening the destination](../apps/android/app/src/main/java/tw/elisewait/app/MainActivity.kt#L212) saves that as an empty district and can clear the village. Shared links can also overwrite location and language on [iOS](../apps/ios/Sources/EliseWaitApp.swift#L413) and Android.

**Change and check.** Give a viewed stop or shared link its own location. Persist a new default only from explicit location settings. Track a stop in the same city, then open a link from another city. Home, Guide and a cold launch should still use the resident’s preferences.

## 2. Keep an in-page reminder alive through tracking

**Web.** In Taipei’s December 18 timetable, press **Remind** on the 14:44 visit. The [row still says Remind](design-audit/remind-after.png). At 390 × 844 the status appeared over 5,000 CSS pixels below that button. Pressing it again cancels the reminder without any visible change in the row.

With the list visible at 14:39 the alert fired. Opening **Track this pickup** first left the tab visible and the reminder stored, but there was no alert. [Changing screens](../crates/trash-web/static/app.js#L285) clears the [only minute timer](../crates/trash-web/static/places.js#L252). The [foreground check](../crates/trash-web/static/places.js#L836) depends on the list screen. This affects in-page alerts. Home push notifications use a separate delivery path.

**Change and check.** Label the action **Remind in this tab**. After selection, show **Alert set for 14:39 · Cancel** at the stop, update the accessible state, and offer device push where available. Keep one foreground check across list and detail. Test both routes, a return to the list, and cancellation. A visible tab should announce the alert exactly once.

## 3. End a successful save and explain the scheduling limit

**Native.** The [iOS editor](../apps/ios/Sources/NativeReminders.swift#L536) and [Android editor](../apps/android/app/src/main/java/tw/elisewait/app/ReminderPanel.kt#L151) reset to the same default one-time reminder with fresh IDs after a successful save. The scheduled list updates further down. Replaying two such requests against the [local Worker](../cloudflare/native-reminders.mjs#L78) produced two accepted jobs and two simulated dispatches.

A separate problem occurs when choosing a valid visit more than seven days away from Agenda. Both editors can offer Save, while the [server rejects the pickup](../cloudflare/native-reminders.mjs#L9) and the app asks the resident to check otherwise valid fields.

**Change and check.** Replace the form with the stop name, next alert time, **Edit** and **Cancel**. Reopening the same visit should show the existing reminder. Protect against exact duplicates while allowing intentional different lead times. For a visit outside the rolling seven-day window, show when scheduling opens before requesting permission. Check the boundary at seven days and one minute beyond it.

## 4. Give stop details a real date

**iPhone and iPad.** Choose **Places → All dates** and open Fixture Lane 81 from the list. The [iPhone detail](design-audit/native-examples.png) still offered **Set pickup reminder**, with no date picker or 19:30 time. The [fixture](../scripts/stage-ios-regional-fixture.mjs#L63) serves every day. The [list](../apps/ios/Sources/Services.swift#L931) passes an empty date to [visit detail](../crates/trash-mobile/src/places/discovery.rs#L278), while [map selection](../apps/ios/Sources/Services.swift#L985) supplies today.

**Change and check.** Keep All dates as a list filter. Open details on a clearly labeled date, show service status and materials, and enable a reminder only for a valid visit. Verify identical details from list and map, with All dates preserved on return.

## 5. Make active filters visible and removable

**Native.** Open Taipei’s PET bottle rule, go to pickups, choose Friday December 18 and switch to General waste. The original Tuesday/Thursday/Saturday restriction survives. The native directory returned **zero matches with the old filter and 3,945 without it**. The [iOS](../apps/ios/Sources/Services.swift#L184) and [Android](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L196) screens pass the original weekdays to the [eligibility check](../crates/trash-core/src/visits.rs#L221).

Typing an impossible date such as `2026-02-30` and switching to Public bins can also empty a populated directory. [Date parsing](../crates/trash-mobile/src/places/discovery.rs#L65) runs before inventory selection. The date field disappears, but the bad value remains. The local Taipei data contained 763 public bins and 1,179 clothing bins.

**Change and check.** Show a removable **PET bottle · Tue / Thu / Sat** filter. Clear item restrictions on material change as [web does](../crates/trash-web/static/places.js#L372). Reuse the existing [Apple](../apps/ios/Sources/VisitTimetable.swift#L45) and [Android](../apps/android/app/src/main/java/tw/elisewait/app/VisitTimetable.kt#L40) date pickers. Ignore pickup dates in bin searches. Keep the last valid date while editing and explain an invalid entry beside the field. Test an [Android Agenda jump](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L467) after a saved-only search. A new request should start with just the filters it specifies.

## 6. Translate the view without resetting the search

**Web.** In Taipei Places, search for 中山, select General waste and December 18. [English showed 400 matches](design-audit/filters-before.png). Switching to 繁中 [cleared the search and material, returned to December 15 and showed 3,956](design-audit/filters-after.png). [Local filter edits](../crates/trash-web/static/places.js#L358) and [language navigation](../crates/trash-web/static/app.js#L1058) read different state.

**Change and check.** Preserve the current query, date, material, saved-only option, selection and map position when changing language. Test both directions with a fixed clock. The same stop IDs should remain. Keep transient searches in memory if they should stay out of shared links.

## 7. Make the next eligible day the first action

**All ports.** On Tuesday December 15 in Taipei, [Newspaper / 報紙](design-audit/paper-item-en.png) correctly lists Monday and Friday. **Find eligible pickups** opens Tuesday with [zero matches](design-audit/paper-no-matches.png). The secondary Friday link works. The native directory returned 3,945 eligible recycling entries for Friday. The same action order appears on [web](../crates/trash-web/static/app.js#L655), [iOS](../apps/ios/Sources/EliseWaitApp.swift#L552) and [Android](../apps/android/app/src/main/java/tw/elisewait/app/MainActivity.kt#L584).

**Change and check.** Put **See pickups for Fri, Dec 18** right after the preparation instructions. Keep **Check a different day** and any official suspension visible. Preserve district, village, condition, stream and weekdays. When a date cannot be verified, link to the timetable or municipal contact without promising a pickup. Retain the [holiday test](../tests/places-acceptance.mjs#L19) through the explicit date action.

## 8. Keep the featured stop in the expanded list

**All ports.** With a test pin at 25.033964, 121.564472 on December 15 at 16:05, [Home showed a pickup 244 m away](design-audit/saved-home.png), plus alternatives within 800 m. **All pickup stops today** [returned no matches](design-audit/all-pickups.png) because it opened at 100 m. The same initial radius is in [web](../crates/trash-web/static/home-nearby.js#L285), [iOS](../apps/ios/Sources/Services.swift#L1277) and [Android](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L214).

**Change and check.** Start with a radius covering the local preview and name it in the link. Keep farther saved stops separate and labeled. Put filters before results, especially on [Android](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L1133) where up to 50 full cards can precede them. Confirm that the featured visit remains visible until the resident narrows the search. If empty, offer the next useful distance. Update the [100 m default test](../tests/home-point-acceptance.mjs#L87) to cover both a close and a distant preview.

## A smaller, more useful interface

[Compare first visit, home set and item lookup](design-audit/comparison.html). These are illustrative layouts with local data. The existing four material colors and icons work across ports. Keep them with their text labels, use green for the main action, and reserve extra emphasis for service changes. Preserve language switching, official evidence and help.

### Make Home depend on what the app knows

- **City or district only.** Show today’s materials and the geographic scope first. Offer **設定住家位置 / Set home location** and **依行政區找站點 / Browse stops by district** without requiring GPS. A timed drop-off should say **限時收受點 / Timed drop-off** above its hours. A citywide example should never look like a personal recommendation.
- **Home or saved stop.** Put time, address, scheduled versus live status, materials and walking distance together. Identify a saved stop explicitly when it outranks a nearer one. For a pickup hours away, lead with **Set reminder**. As the window approaches, prioritize directions or tracking when available. Keep the order stable while someone is using the screen.
- **Suspended, unverified or offline.** Keep the exception or missing-data message above the ordinary schedule. Show the applicable date, cached status and an official fallback. A failed download, an empty search and no service today need different messages.

The [English web screen](design-audit/home-en390.png) placed Set home at y=792 on a 390 × 844 display. The fixed navigation began at y=788. The Chinese button began at y=755. On 1366 × 768 desktop, the English button started at y=789. The [large-text iPhone capture](design-audit/native-examples.png) shows only branding, date, heading, city and shortcuts above the tabs. Shorten the heading and remove the duplicate Agenda shortcut before reducing type size or touch targets.

### Changes by screen

| Screen | Smallest useful change | How to check it |
| --- | --- | --- |
| Places | Put place type, search and active date above the map. Put optional criteria under **Filters** with an active count. Keep the map and list one tap apart. Web search began at y=959 on a 390 × 844 display and y=1002 on desktop. [Android](design-audit/android-places.png) and [iOS](../apps/ios/Sources/Services.swift#L914) put search after several controls. | At phone width, search is reachable before scrolling over a map or past advanced options. A list remains usable when tiles fail. |
| Location editor | Replace competing **Done** and **Save home point** controls with **Save home** and **Cancel**. Keep manual coordinates available under an expansion. On [iOS](../apps/ios/Sources/Services.swift#L2265) a GPS draft already changes locality. [Android Done](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L996) closes separately from saving. | Cancel restores the old pin and locality. Save updates them together and returns to the new Home state. |
| Stop list | Keep time, address and materials visible. Expand the selected row for route, save, alerts and directions. The [web list refresh](../crates/trash-web/static/places.js#L697) replaced the focused Track link with focus on the page body during a simulated minute tick. | Keyboard focus remains on the same stop and action after refresh, or moves predictably if it expires. Announce a meaningful change once. |
| Live map | Android draws [vehicle markers](../apps/android/app/src/main/java/tw/elisewait/app/PickupMap.kt#L143) but the [tap handler](../apps/android/app/src/main/java/tw/elisewait/app/PickupMap.kt#L175) checks only pins and clusters. Open a short vehicle summary with route and observation time. Distinguish live positions from a different day’s timetable. | Selecting a vehicle and its directory entry shows the same report. A stale observation never reads as an arrival estimate. |
| Agenda, Guide and bulky waste | Keep day, status and material visible together. Put preparation, restrictions and the applicable next action before tags, repeated source names and photos. Preserve the item and district through booking. | Test a suspension, a condition-dependent item, and a sofa in two districts. Keep the official notice, contact and source one action away. |

**Large screens.** Use the existing desktop side-by-side pickup and materials layout as the reference for [iPad Home](native-parity-evidence/ipad-redesigned-home.png). Keep platform navigation, including the [right-side bar in split view](native-parity-evidence/iphone-duo-inner-split.png). On [wide Android Places](../apps/android/app/src/main/java/tw/elisewait/app/Services.kt#L1520), clear or mark a selected stop when new filters exclude it. Collapse to one column when text grows or the window narrows. Check that resizing preserves the chosen date, query and selection.

## Scope and confidence

- **Snapshot.** Current workspace on `codex/native-apps`, based on `b1c172b`, including the uncommitted native ports. This is a local audit. Counts are reproduction examples from the bundled data.
- **Web.** Headless Chrome, English and Traditional Chinese, 13 views at 320 × 568, 390 × 844, 768 × 1024 and 1366 × 768. No horizontal page overflow across those 104 checks. The views were Home, Guide, Agenda, stops, both bin types, bulky waste, saved stops, reminders, sources, installation and the two location editors. Layout probes used a fixed Taipei clock and blocked external tiles. Offline data was checked separately through the existing browser tests.
- **Native.** Three existing UI tests passed on an iPhone 17 Pro simulator running iOS 27.2. A separate reproduction confirmed the missing date and time. The isolated harness used regional fixtures and a local share check. Six existing Android tests passed on an offline API 35 Pixel 6 emulator using the December 8 debug APKs. The district reproduction used local Taipei data. [Native evidence](design-audit/native-examples.png) shows Android before and after tracking plus iPhone large text on the top row, and iPhone All dates, detail and standard Home below.
- **Checks.** All 82 selected Node tests passed. The duplicate-job test used a simulated sender. The date and weekday cases used the native Rust directory. The iPad, foldable and wide Android assessment used existing captures or layout code. Physical devices, installed PWA behavior on iOS, real push delivery, live GPS and production services were outside this run.

To repeat the existing automated checks against a built `dist/`, run the following from the repository root. The manual cases above cover additional transitions that the passing suite misses.

```sh
node --test --test-concurrency=3 tests/*-browser.test.mjs tests/truck-mobile.test.mjs \
  tests/waste-types.test.mjs tests/native-waste-appearance.test.mjs \
  tests/home-nearby.test.mjs tests/item-days.test.mjs tests/schedule-days.test.mjs \
  cloudflare/native-reminders.test.mjs
```

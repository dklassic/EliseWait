import XCTest

final class RegionalJourneyTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testSofaBookingKeepsItemAndDistrict() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", "萬華區"]
        app.launch()

        app.selectTab(.sorting)
        let query = app.textFields["sorting-query"]
        app.revealInLeadingList(query)
        XCTAssertTrue(query.isHittable)
        query.tap()
        if let value = query.value as? String, value != query.placeholderValue, !value.isEmpty {
            query.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        query.typeText("sofa")
        let result = app.buttons["sorting-result-sofa"]
        app.revealInLeadingList(result)
        XCTAssertTrue(result.isHittable)
        result.tap()
        let booking = app.buttons[text("See bulky waste pickup options", "查看大型廢棄物預約方式")]
        XCTAssertTrue(booking.waitForExistence(timeout: 10))
        let detailStart = app.coordinate(withNormalizedOffset: CGVector(dx: 0.72, dy: 0.72))
        let detailEnd = app.coordinate(withNormalizedOffset: CGVector(dx: 0.72, dy: 0.34))
        for _ in 0..<5 where !booking.isHittable { detailStart.press(forDuration: 0.05, thenDragTo: detailEnd) }
        if !booking.isHittable {
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.lifetime = .keepAlways
            add(screenshot)
        }
        XCTAssertTrue(booking.isHittable, "Booking button frame: \(booking.frame)")
        booking.tap()
        let type = app.buttons["bulky-item-type"]
        XCTAssertTrue(type.waitForExistence(timeout: 10))
        XCTAssertEqual(type.value as? String, text("Sofas, cabinets, tables and chairs", "沙發、櫥櫃、桌椅"))
        let districtTeam = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", text("Wanhua district cleaning team", "萬華區清潔隊"))).firstMatch
        // A regular-width iPad presents booking in a centered sheet.
        for _ in 0..<5 where !districtTeam.isHittable {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.69))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.36))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(districtTeam.isHittable)
        capture("Sofa-booking", app)
        XCTAssertTrue(districtTeam.exists)
    }

    func testAddressOnlyStopOpensFromSearchAndSavedHome() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        let traditionalChinese = language == "zh-Hant-TW"
        func text(_ en: String, _ zh: String) -> String { traditionalChinese ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        chooseFutureFixtureDate(in: app, language: language)

        let query = app.textFields["place-query"]
        XCTAssertTrue(query.waitForExistence(timeout: 15))
        query.tap()
        query.typeText("Fixture Lane 81\n")
        let stop = app.buttons["place-result-journey-address"]
        revealPickup(stop, in: app)
        stop.tap()

        let save = app.buttons[text("Save stop", "收藏站點")]
        let remove = app.buttons[text("Remove saved stop", "移除收藏")]
        XCTAssertTrue(save.waitForExistence(timeout: 10) || remove.exists)
        if remove.exists { remove.tap() }
        XCTAssertTrue(app.staticTexts["Fixture Lane 81"].exists)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "19:30")).firstMatch.waitForExistence(timeout: 10))
        let directions = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", text("Walking directions", "步行路線"))).firstMatch
        XCTAssertTrue(directions.exists)
        save.tap()
        XCTAssertTrue(remove.waitForExistence(timeout: 5))
        app.buttons[text("Show this route", "查看整條路線")].tap()
        revealPickup(app.buttons["place-result-journey-neighbor"], in: app)
        let filters = app.buttons["place-filters"]
        for _ in 0..<4 where !filters.isHittable { app.swipeDown() }
        filters.tap()
        let stream = app.buttons["place-stream"]
        for _ in 0..<4 where !stream.isHittable { app.swipeDown() }
        XCTAssertTrue(stream.isHittable)
        stream.tap()
        app.buttons[text("General waste", "一般垃圾")].tap()
        revealPickup(app.buttons["share-route"], in: app)
        let mapToggle = app.buttons["places-map-toggle"]
        app.revealInLeadingList(mapToggle)
        mapToggle.tap()
        let map = app.staticTexts[text("Collection and recycling map", "收運與回收地圖")]
        revealPickup(map, in: app)
        let publishedGeometry = app.descendants(matching: .any)["Official fixture geometry"].firstMatch
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let margin = map.frame.minX - 8
        let start = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.84))
        let end = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.37))
        for _ in 0..<4 where !publishedGeometry.isHittable { start.press(forDuration: 0.05, thenDragTo: end) }
        XCTAssertTrue(publishedGeometry.isHittable)

        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 10))
        let saved = app.buttons["saved-stop-taipei-journey-address"]
        for _ in 0..<4 where !saved.isHittable { app.swipeUp() }
        XCTAssertTrue(saved.waitForExistence(timeout: 5))
        saved.tap()
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Fixture Lane 81"].exists)
        if ProcessInfo.processInfo.environment["ELISE_RETIRE_PHASE"] != "save" {
            remove.tap()
            XCTAssertTrue(save.waitForExistence(timeout: 5))
        }
    }

    func testReferenceHouseDirectionsUseThePrintedLocation() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        chooseFutureFixtureDate(in: app, language: language)
        let query = app.textFields["place-query"]
        XCTAssertTrue(query.waitForExistence(timeout: 10))
        query.tap()
        query.typeText("Fixture Lane 95\n")
        let stop = app.buttons["place-result-journey-house-reference"]
        revealPickup(stop, in: app)
        stop.tap()
        let note = app.staticTexts[text("The pin marks the reference house at Fixture Lane 95. The pickup is across the street from it.",
                                       "圖釘標示參考門牌「Fixture Lane 95」，收運點在該門牌正對面。")]
        revealPickup(note, in: app)
        for label in [text("Walking directions to the printed location", "依班表地點查詢步行路線"), text("Address source", "門牌資料")] {
            let link = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
            revealPickup(link, in: app)
        }
    }

    func testCachedDropOffsAndBinsKeepTheirOwnDetails() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        let cityInventory = text("City-managed litter bin", "市管行人垃圾桶")
        let venueInventory = text("Venue-managed litter bin", "場館行人垃圾桶")
        let cases = [
            (text("Public bins", "公共垃圾桶"), "fixture-bin", "Public Bin Fixture Lane", [
                text("Street litter only. Take household waste to a truck or timed drop-off.",
                     "行人垃圾桶限收隨身垃圾。家戶垃圾請交垃圾車或限時收受點。"),
            ], [cityInventory + " · Fixture cleanup team"]),
            (text("Timed drop-offs", "定點收運"), "fixture-facility", "Drop-off Fixture Lane",
             [], ["Fixture hours 06:00–23:00", "02-1234-5678"]),
            (text("Clothing bins", "舊衣回收箱"), "fixture-clothing", "Clothing Fixture Lane", [],
             [text("Permit FIX-8", "許可證號 FIX-8"), text("Address only · map location unverified", "位置待確認，僅提供地址")]),
        ]
        for (kind, id, address, guidance, details) in cases {
            app.launch()
            app.selectTab(.places)
            if id == "fixture-bin" {
                chooseFutureFixtureDate(in: app, language: language)
                let stop = app.buttons["place-result-journey-address"]
                app.revealInLeadingList(stop, maximumSwipes: 8)
                XCTAssertTrue(stop.isHittable)
                stop.tap()
                let route = app.buttons[text("Show this route", "查看整條路線")]
                XCTAssertTrue(route.waitForExistence(timeout: 10))
                route.tap()
                let clearRoute = app.buttons[text("Clear route filter", "清除路線篩選")]
                app.revealInLeadingList(clearRoute, maximumSwipes: 8)
                XCTAssertTrue(clearRoute.isHittable)
            }
            let choice = app.buttons[kind]
            for _ in 0..<8 where !choice.isHittable { app.swipeDown() }
            XCTAssertTrue(choice.isHittable)
            choice.tap()
            for line in guidance { XCTAssertTrue(app.staticTexts[line].waitForExistence(timeout: 5)) }
            let result = app.buttons["place-result-" + id]
            // Wide layouts scroll results independently of the filters in the leading pane.
            let resultsX: CGFloat = 0.72
            if id == "fixture-bin" {
                let inventory = app.buttons["bin-inventory"]
                let venue = app.buttons["place-result-fixture-venue-bin"]
                let both = text("Both inventories", "全部")
                for label in [venueInventory, cityInventory, both] {
                    revealPickup(inventory, in: app)
                    inventory.tap()
                    app.buttons[label].tap()
                    XCTAssertEqual(inventory.value as? String, label)
                    if label == venueInventory {
                        revealPickup(venue, in: app, x: resultsX)
                        XCTAssertFalse(result.exists)
                    } else if label == cityInventory {
                        revealPickup(result, in: app, x: resultsX)
                        XCTAssertFalse(venue.exists)
                    } else {
                        revealPickup(result, in: app, x: resultsX)
                        XCTAssertFalse(venue.exists)
                        let more = app.buttons["places-load-more"]
                        revealPickup(more, in: app, x: resultsX)
                        more.tap()
                        revealPickup(venue, in: app, x: resultsX)
                        XCTAssertFalse(more.exists)
                        let start = app.coordinate(withNormalizedOffset: CGVector(dx: resultsX, dy: 0.34))
                        let end = app.coordinate(withNormalizedOffset: CGVector(dx: resultsX, dy: 0.76))
                        for _ in 0..<8 where !result.isHittable { start.press(forDuration: 0.05, thenDragTo: end) }
                    }
                }
            }
            revealPickup(result, in: app, x: resultsX)
            result.tap()
            XCTAssertTrue(app.staticTexts[address].waitForExistence(timeout: 10))
            for line in details { XCTAssertTrue(app.staticTexts[line].waitForExistence(timeout: 5), line) }
            XCTAssertFalse(app.buttons[text("Official live lookup", "官方即時查詢")].exists)
            if id == "fixture-facility" {
                let reminder = app.buttons[text("Set pickup reminder", "設定收運提醒")]
                XCTAssertTrue(reminder.waitForExistence(timeout: 5))
                reminder.tap()
                let opening = app.buttons["facility-opening-time"]
                let save = app.buttons[text("Save reminder", "儲存提醒")]
                XCTAssertTrue(opening.waitForExistence(timeout: 5))
                XCTAssertFalse(save.isEnabled)
                let week = app.buttons["reminder-week"]
                revealPickup(week, in: app)
                XCTAssertTrue(week.waitForExistence(timeout: 5))
                week.tap()
                let formatter = DateFormatter()
                formatter.locale = Locale(identifier: "en_US_POSIX")
                formatter.timeZone = TimeZone(identifier: "Asia/Taipei")
                formatter.dateFormat = "yyyy-MM-dd"
                let tomorrow = formatter.string(from: Date.now.addingTimeInterval(86_400))
                let day = app.buttons["reminder-day-" + tomorrow]
                revealPickup(day, in: app)
                day.tap()
                opening.tap()
                XCTAssertTrue(app.buttons["06:00"].exists)
                app.buttons["18:00"].tap()
                XCTAssertEqual(opening.value as? String, "18:00")
                // Choosing a time adds the reminder details above Save in the sheet.
                for _ in 0..<3 where !save.exists || !save.isHittable { app.swipeUp() }
                XCTAssertTrue(save.waitForExistence(timeout: 5))
                XCTAssertTrue(save.isEnabled)
            }
            app.terminate()
        }
    }

    func testMissingDirectoryOffersOfficialSource() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func t(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "new-taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        XCTAssertTrue(app.buttons["place-type-schedule"].waitForExistence(timeout: 10))
        for (kind, message, link) in [
            (t("Public bins", "公共垃圾桶"), t("Local bin inventory unverified.", "當地垃圾桶清冊待確認。"),
             t("Local waste service", "當地清運服務")),
            (t("Clothing bins", "舊衣回收箱"),
             t("The clothing-bin directory is unavailable here. Check the official recycling service for local options.",
               "尚未收錄此地區的舊衣回收箱。可透過官方資訊查詢收受地點。"),
             t("Local clothing recycling information", "地方政府舊衣回收資訊")),
        ] {
            app.revealInLeadingList(app.buttons[kind])
            app.buttons[kind].tap()
            XCTAssertTrue(app.staticTexts[message].waitForExistence(timeout: 10))
            let source = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", link)).firstMatch
            XCTAssertTrue(source.isHittable)
            XCTAssertFalse(app.textFields["place-query"].exists)
            XCTAssertFalse(app.buttons["places-map-toggle"].exists)
        }
        let stops = app.buttons["place-type-schedule"]
        app.revealInLeadingList(stops)
        stops.tap()
        let localStop = app.buttons["place-result-journey-local-stop"]
        app.revealInLeadingList(localStop)
        XCTAssertTrue(localStop.isHittable)
    }

    func testRetiredStopRemainsIdentifiableAndRemovable() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_RETIRE_PHASE"] == "check",
                          "Save the address-only fixture, then stage the edition with --retired")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 10))
        let saved = app.buttons["saved-stop-taipei-journey-address"]
        for _ in 0..<4 where !saved.isHittable { app.swipeUp() }
        XCTAssertTrue(saved.waitForExistence(timeout: 5))
        XCTAssertEqual(saved.label, "Fixture Lane 81")
        saved.tap()
        let retired = app.staticTexts[text("This stop is no longer listed in the current timetable.", "目前班表已不再列出此站點。")]
        XCTAssertTrue(retired.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Fixture Lane 81"].exists)
        XCTAssertFalse(app.buttons[text("Set pickup reminder", "設定收運提醒")].exists)
        let remove = app.buttons[text("Remove saved stop", "移除收藏")]
        remove.tap()
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: remove)
        XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 5), .completed)
    }

    func testAllDatesOpensDatedPickupAndRetainsListFilter() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1", "Requires regional fixture")
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        XCTAssertTrue(app.buttons["All dates"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.textFields["place-query"].isHittable)
        capture("Places", app)
        app.buttons["All dates"].tap()
        let stop = app.buttons["place-result-journey-address"]
        app.revealInLeadingList(stop)
        stop.tap()
        XCTAssertTrue(app.datePickers.firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "19:30")).firstMatch.waitForExistence(timeout: 10))
        capture("All-dates-detail", app)

        // This stop has daily service but no confirmed material-specific schedule.
        let reminder = app.buttons["Set pickup reminder"]
        XCTAssertTrue(reminder.waitForExistence(timeout: 10))
        app.buttons["Material"].tap()
        app.buttons["General waste"].tap()
        XCTAssertTrue(app.staticTexts["This visit is outside the confirmed schedule for the selected date and material."].waitForExistence(timeout: 10))
        XCTAssertFalse(reminder.exists)
        app.buttons["Material"].tap()
        app.buttons["All materials"].tap()
        XCTAssertTrue(reminder.waitForExistence(timeout: 10))
        if !app.buttons["Today"].isHittable { app.navigationBars.buttons.element(boundBy: 0).tap() }
        XCTAssertTrue(app.buttons["Today"].waitForExistence(timeout: 5))
    }

    func testNewspaperOffersDatedActionAndMaterialChangeRemovesDays() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1", "Requires regional fixture")
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.sorting)
        let query = app.textFields["sorting-query"]
        app.revealInLeadingList(query)
        query.tap()
        query.typeText("newspaper")
        let result = app.buttons["sorting-result-newspaper"]
        app.revealInLeadingList(result)
        result.tap()
        let action = app.buttons["item-next-pickup"]
        app.revealInLeadingList(action)
        XCTAssertTrue(action.label.hasPrefix("See pickups for "))
        let preparation = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Remove plastic covers")).firstMatch
        XCTAssertTrue(preparation.exists)
        XCTAssertLessThan(preparation.frame.minY, action.frame.minY)
        capture("Newspaper", app)
        action.tap()
        let itemFilter = app.buttons["place-item-filter"]
        XCTAssertTrue(itemFilter.waitForExistence(timeout: 10))
        XCTAssertTrue(itemFilter.label.contains("Mon"))
        XCTAssertTrue(itemFilter.label.contains("Fri"))
        capture("Newspaper-places", app)
        app.buttons["place-filters"].tap()
        let stream = app.buttons["place-stream"]
        app.revealInLeadingList(stream)
        stream.tap()
        app.buttons["General waste"].firstMatch.tap()
        XCTAssertTrue(itemFilter.waitForNonExistence(timeout: 5))
    }

    private func capture(_ name: String, _ app: XCUIApplication) {
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }

    func testCachedTimetableOpensWithMapVisible() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        chooseFutureFixtureDate(in: app, language: language)

        let mapToggle = app.buttons["places-map-toggle"]
        XCTAssertTrue(mapToggle.waitForExistence(timeout: 10))
        for _ in 0..<3 where !mapToggle.isHittable { app.swipeUp() }
        XCTAssertTrue(mapToggle.isHittable)
        XCTAssertEqual(mapToggle.label, text("Show map", "顯示地圖"))
        mapToggle.tap()
        let enabled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label == %@", text("Hide map", "隱藏地圖")), object: mapToggle)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 5), .completed)
        let map = app.staticTexts[text("Collection and recycling map", "收運與回收地圖")]
        revealPickup(map, in: app)
        let stop = app.buttons["place-result-journey-address"]
        // The map handles drags within its frame as pan gestures.
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let margin = map.frame.minX - 8
        let start = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.84))
        let end = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.3))
        for _ in 0..<4 where !stop.isHittable { start.press(forDuration: 0.05, thenDragTo: end) }
        XCTAssertTrue(stop.isHittable)
        stop.tap()
        XCTAssertTrue(app.staticTexts["Fixture Lane 81"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "19:30")).firstMatch.waitForExistence(timeout: 10))
    }

    func testCachedMapPinKeepsItsTimetableAfterRotation() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "zh-Hant-TW" ? zh : en }
        let device = XCUIDevice.shared
        let originalOrientation = device.orientation
        defer { device.orientation = originalOrientation == .unknown ? .portrait : originalOrientation }
        device.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)

        // The reference house also has a pin and can be the first upcoming stop.
        let query = app.textFields["place-query"]
        XCTAssertTrue(query.waitForExistence(timeout: 10))
        query.tap()
        query.typeText("Taipei home fixture\n")

        let toggle = app.buttons["places-map-toggle"]
        revealPickup(toggle, in: app)
        XCTAssertTrue(toggle.isHittable)
        toggle.tap()

        let map = app.staticTexts[text("Collection and recycling map", "收運與回收地圖")]
        revealPickup(map, in: app)
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let margin = map.frame.minX - 8
        let start = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.82))
        let end = origin.withOffset(CGVector(dx: margin, dy: app.frame.height * 0.43))
        for _ in 0..<4 where !app.frame.insetBy(dx: 0, dy: 40).contains(map.frame) {
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(app.frame.insetBy(dx: 0, dy: 40).contains(map.frame))

        // MapKit's marker bubble is drawn just above its geographic point.
        let pin = map.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .withOffset(CGVector(dx: 0, dy: -20))
        pin.tap()
        let reminder = app.buttons[text("Set pickup reminder", "設定收運提醒")]
        XCTAssertTrue(reminder.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Taipei home fixture"].exists)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "23:59")).firstMatch.exists)

        device.orientation = .landscapeLeft
        let landscape = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.frame.width > app.frame.height }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [landscape], timeout: 8), .completed)
        XCTAssertTrue(reminder.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Taipei home fixture"].exists)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "23:59")).firstMatch.exists)
    }

    func testCachedPlacesAccessibility() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        continueAfterFailure = true
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.places)
        chooseFutureFixtureDate(in: app, language: language)

        let label = language == "en" ? "Timetable retrieved" : "班表擷取時間"
        let retrieved = app.staticTexts[label + " · 2026-12-04T17:00:00+08:00"]
        app.revealInLeadingList(retrieved, maximumSwipes: 12)
        XCTAssertTrue(retrieved.isHittable)
        let stop = app.buttons["place-result-journey-address"]
        revealPickup(stop, in: app)
        XCTAssertTrue(stop.isHittable)
        if ProcessInfo.processInfo.environment["ELISE_AUDIT_FULL_WIDTH"] == "1" {
            XCTAssertFalse(app.staticTexts[language == "en" ? "Choose a place" : "選擇地點"].exists)
        }
        try app.auditEliseWaitControls()
        // A Dynamic Type audit can reposition the list.
        revealPickup(stop, in: app)
        stop.tap()
        XCTAssertTrue(app.staticTexts["Fixture Lane 81"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "19:30")).firstMatch.waitForExistence(timeout: 10))
        try app.auditEliseWaitControls()
    }

    func testHomeOffersAnAddressOnlyDropOffWithoutAHomePoint() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", "",
                                "-home-latitude", "", "-home-longitude", "", "-home-municipality", "", "-saved-stops", ""]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 10))
        let facility = app.buttons["upcoming-stop-fixture-address-only-facility"]
        app.revealInLeadingList(facility)
        XCTAssertTrue(facility.isHittable)
        facility.tap()
        XCTAssertTrue(app.staticTexts["Address-only Drop-off Lane"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Fixture hours 00:00–24:00"].exists)
        app.selectTab(.home)
        let truckMap = app.buttons[language == "en" ? "View truck map" : "查看垃圾車地圖"]
        app.revealInLeadingList(truckMap)
        truckMap.tap()
        let toggle = app.buttons["places-map-toggle"]
        app.revealInLeadingList(toggle)
        XCTAssertTrue(toggle.isHittable)
        XCTAssertEqual(toggle.label, language == "en" ? "Hide map" : "隱藏地圖")
    }

    func testHomePreviewFollowsTheSelectedMunicipalityWithALegacyHomePoint() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Stage the simulator edition with scripts/stage-ios-regional-fixture.mjs")
        let language = ProcessInfo.processInfo.environment["ELISE_REGIONAL_LANGUAGE"] ?? "en"
        let traditionalChinese = language == "zh-Hant-TW"
        func text(_ en: String, _ zh: String) -> String { traditionalChinese ? zh : en }
        let app = XCUIApplication()
        // Ignore the stop saved for the retirement journey for this launch only.
        app.launchArguments += ["-language", language, "-district", "", "-home-latitude", "25.033964",
                                "-home-longitude", "121.564472", "-home-municipality", "", "-saved-stops", ""]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 10))

        let nearby = app.buttons["upcoming-stop-journey-near-home"]
        let otherCity = app.buttons["upcoming-stop-journey-local-stop"]
        let taipei = text("Taipei City", "臺北市")
        chooseMunicipality(taipei, in: app)
        revealPickup(nearby, in: app)
        XCTAssertFalse(otherCity.exists)

        chooseMunicipality(text("New Taipei City", "新北市"), in: app)
        revealPickup(otherCity, in: app)
        XCTAssertFalse(nearby.exists)

        chooseMunicipality(taipei, in: app)
        revealPickup(nearby, in: app)
        XCTAssertFalse(otherCity.exists)
    }

    private func chooseMunicipality(_ name: String, in app: XCUIApplication) {
        let locality = app.buttons["home-locality"]
        for _ in 0..<5 where !locality.isHittable { app.swipeDown() }
        locality.tap()
        let picker = app.buttons["service-municipality"]
        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        if picker.value as? String != name {
            picker.tap()
            let choice = app.buttons[name].firstMatch
            XCTAssertTrue(choice.waitForExistence(timeout: 5))
            choice.tap()
            XCTAssertEqual(picker.value as? String, name)
        }
        app.buttons["home-settings-done"].tap()
    }

    // Today's discovery omits ended visits. These journeys exercise published calls at fixed clock times.
    private func chooseFutureFixtureDate(in app: XCUIApplication, language: String) {
        let filters = app.buttons["place-filters"]
        app.revealInLeadingList(filters)
        filters.tap()
        let manual = app.buttons["place-enter-date"]
        app.revealInLeadingList(manual)
        manual.tap()
        let field = app.textFields[language == "en" ? "Date (YYYY-MM-DD)" : "日期（年-月-日）"]
        app.revealInLeadingList(field)
        XCTAssertTrue(field.isHittable)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Taipei")
        formatter.dateFormat = "yyyy-MM-dd"
        let future = formatter.string(from: Date.now.addingTimeInterval(86_400))
        // The simulator can report a partial value while delivering the keyboard events.
        for _ in 0..<2 {
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            let count = (field.value as? String)?.count ?? 10
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count) + future + "\n")
            let entered = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", future), object: field)
            if XCTWaiter.wait(for: [entered], timeout: 5) == .completed { break }
        }
        XCTAssertEqual(field.value as? String, future)
        for _ in 0..<4 where !filters.isHittable { app.swipeDown() }
        filters.tap()
        for _ in 0..<4 where !app.textFields["place-query"].isHittable { app.swipeDown() }
    }

    private func revealPickup(_ element: XCUIElement, in app: XCUIApplication, x: CGFloat = 0.02) {
        // The list is lazy and map gestures pan its content. Drag in the inset outside the map.
        let above = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.28))
        let below = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.76))
        for (start, end) in [(below, above), (above, below)] {
            for _ in 0..<10 {
                if element.exists && element.isHittable { return }
                start.press(forDuration: 0.05, thenDragTo: end)
            }
        }
        if !element.exists || !element.isHittable {
            let tree = XCTAttachment(string: app.debugDescription)
            tree.name = "Directory accessibility hierarchy"
            tree.lifetime = .keepAlways
            add(tree)
        }
        XCTAssertTrue(element.exists && element.isHittable, element.debugDescription)
    }
}

extension RegionalJourneyTests {
    func testPublicMinistryDirectoryOpensReviewedHsinchuStop() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_PUBLIC_MINISTRY"] == "1",
                          "Opt into the public Hsinchu County timetable journey.")
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "hsinchu-county", "-district", ""]
        app.launch()
        app.selectTab(.places)
        let open = app.buttons["ministry-directory"]
        app.revealInLeadingList(open)
        XCTAssertTrue(open.isHittable)
        open.tap()
        let query = app.textFields["ministry-query"]
        XCTAssertTrue(query.waitForExistence(timeout: 45))
        query.tap()
        query.typeText("J30220028")
        let route = app.buttons["ministry-route-6091450028"]
        XCTAssertTrue(route.waitForExistence(timeout: 10))
        route.tap()
        let stop = app.buttons["ministry-card-ministry-6091450028-7552653677"]
        app.revealInLeadingList(stop)
        XCTAssertTrue(stop.isHittable)
        stop.tap()
        let label = app.descendants(matching: .any)["ministry-card-address"].firstMatch
        XCTAssertTrue(label.waitForExistence(timeout: 10))
        XCTAssertTrue(label.label.contains("十興路292巷"), label.label)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "J30220028")).firstMatch.exists)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "Hsinchu County official Ministry timetable"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

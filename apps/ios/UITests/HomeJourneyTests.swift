import XCTest

final class HomeJourneyTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testDuoRightSideNavigation() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_VERIFY_DUO_RIGHT_BAR"] == "1",
                          "Run on an iPhone Duo with the system tab bar on the right.")
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        app.launch()

        let locality = app.buttons["home-locality"]
        XCTAssertTrue(locality.waitForExistence(timeout: 15))
        let masthead = app.staticTexts["home-today"]
        XCTAssertTrue(masthead.isHittable)
        let destinations: [AppTab] = [.home, .sorting, .agenda, .places, .more]
        let home = app.tabButton(.home)
        let more = app.tabButton(.more)
        XCTAssertTrue(home.isHittable)
        XCTAssertTrue(more.isHittable)
        XCTAssertTrue(home.isSelected)
        XCTAssertEqual(home.frame.midX, more.frame.midX, accuracy: 2)
        XCTAssertGreaterThan(more.frame.midY, home.frame.midY)
        XCTAssertLessThanOrEqual(masthead.frame.maxX, home.frame.minX + 2)

        let start = XCTAttachment(screenshot: app.screenshot())
        start.name = "iPhone Duo Home with the right-side system tab bar"
        start.lifetime = .keepAlways
        add(start)

        for tab in destinations.dropFirst() {
            app.selectTab(tab)
            let item = app.tabButton(tab)
            XCTAssertTrue(item.isSelected, "Expected \(tab.rawValue) to be selected")
            XCTAssertTrue(item.isHittable)
            XCTAssertGreaterThan(item.frame.midX, app.frame.midX)
        }
        app.selectTab(.home)
        XCTAssertTrue(locality.isHittable)
    }

    func testAgendaAndGuideRetainSelectionsAfterRotation() throws {
        let device = XCUIDevice.shared
        let original = device.orientation
        addTeardownBlock { XCUIDevice.shared.orientation = original == .unknown ? .portrait : original }
        device.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.agenda)
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.timeZone = TimeZone(identifier: "Asia/Taipei")
        date.dateFormat = "yyyy-MM-dd"
        let tomorrow = date.string(from: Date.now.addingTimeInterval(86_400))
        let day = app.buttons["agenda-date-" + tomorrow]
        try XCTSkipUnless(app.frame.width >= 800, "Requires a wide landscape window.")
        app.revealInLeadingList(day)
        XCTAssertTrue(day.isHittable)
        day.tap()
        let stops = app.buttons["agenda-find-stops-" + tomorrow]
        XCTAssertTrue(stops.waitForExistence(timeout: 8))
        XCTAssertTrue(day.isSelected)
        XCTAssertGreaterThan(stops.frame.minX, day.frame.maxX)
        device.orientation = .portrait
        XCTAssertTrue(stops.waitForExistence(timeout: 8))

        device.orientation = .landscapeLeft
        app.selectTab(.sorting)
        let search = app.textFields["sorting-query"]
        let example = app.buttons["Bamboo shoot husk"]
        XCTAssertTrue(example.waitForExistence(timeout: 10))
        XCTAssertGreaterThan(example.frame.minX, search.frame.maxX)
        example.tap()
        let result = app.buttons["sorting-result-bamboo-shoot-husk"]
        XCTAssertTrue(result.waitForExistence(timeout: 10))
        result.tap()
        XCTAssertTrue(app.buttons["share-item-guidance"].waitForExistence(timeout: 10))
        XCTAssertTrue(result.isSelected)
        device.orientation = .portrait
        XCTAssertTrue(app.buttons["share-item-guidance"].waitForExistence(timeout: 10))
        device.orientation = .landscapeLeft
        XCTAssertTrue(result.waitForExistence(timeout: 8))
        XCTAssertEqual(search.value as? String, "Bamboo shoot husk")
        XCTAssertTrue(result.isSelected)
        XCTAssertTrue(app.buttons["share-item-guidance"].exists)
    }

    func testColdLaunchOpensHomeAndReturnsFromEveryPrimaryTab() {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", "",
                                "-home-latitude", "", "-home-longitude", "", "-saved-stops", ""]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.textFields["sorting-query"].exists)
        let home = app.buttons["home-edit-location"]
        XCTAssertTrue(home.waitForExistence(timeout: 10))
        XCTAssertTrue(home.isHittable)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Home-first-visit"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.selectTab(.sorting)
        XCTAssertTrue(app.textFields["sorting-query"].waitForExistence(timeout: 10))
        app.selectTab(.home)
        for tab in [AppTab.places, .agenda] {
            if tab == .places {
                let browse = app.buttons["home-browse-district"]
                app.revealInLeadingList(browse)
                XCTAssertTrue(browse.isHittable)
                browse.tap()
            } else {
                app.selectTab(tab)
            }
            let selected = app.tabButton(tab)
            XCTAssertTrue(selected.isSelected)
            app.selectTab(.home)
            let locality = app.buttons["home-locality"]
            for _ in 0..<6 where !locality.isHittable { app.swipeDown() }
            XCTAssertTrue(locality.isHittable)
        }
        app.selectTab(.more)
        XCTAssertTrue(app.buttons["sorting-language"].waitForExistence(timeout: 5))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 10))
    }

    func testSharedItemOpensItsGuidanceAndCanReturnHome() throws {
        let app = XCUIApplication()
        let link = try XCTUnwrap(URL(string: "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/bamboo-shoot-husk?lang=en"))
        app.open(link)
        XCTAssertTrue(app.staticTexts["Food scraps"].waitForExistence(timeout: 15))
        app.selectTab(.home)
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 5))
    }

    func testFirstLaunchLoadsUpcomingPickupWithoutInteraction() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_VERIFY_FIRST_LAUNCH_TIMETABLE"] == "1",
                          "Run on a fresh simulator with a published pickup remaining today.")
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 30))
        let pickup = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "upcoming-stop-")).firstMatch
        XCTAssertTrue(pickup.waitForExistence(timeout: 180), "Home did not load a live pickup on first launch.")
        XCTAssertNotNil(pickup.label.range(of: #"[0-2][0-9]:[0-5][0-9]"#, options: .regularExpression))
        let evidence = XCTAttachment(string: app.buttons["home-locality"].label + "\n" + pickup.label)
        evidence.name = "Automatically loaded first-launch pickup"
        evidence.lifetime = .keepAlways
        add(evidence)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "First-launch Home with no user interaction"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    func testDownloadSelectedMunicipalityAndShowUpcomingPickups() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_VERIFY_LIVE_TIMETABLE"] == "1",
                          "Set ELISE_VERIFY_LIVE_TIMETABLE to run the live timetable download.")
        let app = XCUIApplication()
        app.launch()
        let homeLocality = app.buttons["home-locality"]
        XCTAssertTrue(homeLocality.waitForExistence(timeout: 20))
        let originalLocality = homeLocality.label
        app.selectTab(.more)
        let offline = app.buttons.matching(NSPredicate(format: "label IN %@", ["離線資料", "Offline data"])).firstMatch
        XCTAssertTrue(offline.waitForExistence(timeout: 5))
        offline.tap()
        let municipality = app.buttons["service-municipality"]
        XCTAssertTrue(municipality.waitForExistence(timeout: 5))
        let city = try XCTUnwrap(municipality.value as? String)
        XCTAssertFalse(city.isEmpty)
        let download = app.buttons["edition-download"]
        app.revealInLeadingList(download)
        XCTAssertTrue(download.isHittable)
        download.tap()

        let success = app.descendants(matching: .any).matching(identifier: "edition-download-success").firstMatch
        XCTAssertTrue(success.waitForExistence(timeout: 180), "Download did not finish for \(city)")
        XCTAssertTrue(success.label.contains(city), "Unexpected download confirmation: \(success.label)")
        let receipt = XCTAttachment(screenshot: app.screenshot())
        receipt.name = "Timetable downloaded for " + city
        receipt.lifetime = .keepAlways
        add(receipt)

        let done = app.buttons.matching(NSPredicate(format: "label IN %@", ["完成", "Done"])).firstMatch
        XCTAssertTrue(done.isHittable)
        done.tap()
        app.selectTab(.home)
        let pickup = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "upcoming-stop-")).firstMatch
        func checkHomePickup() {
            XCTAssertTrue(homeLocality.waitForExistence(timeout: 10))
            XCTAssertEqual(homeLocality.label, originalLocality)
            XCTAssertTrue(pickup.waitForExistence(timeout: 30), "No upcoming timetable row on Home for \(city)")
            app.revealInLeadingList(pickup)
            XCTAssertTrue(pickup.isHittable)
            let text = ([pickup.label] + pickup.staticTexts.allElementsBoundByIndex.map(\.label)).joined(separator: " ")
            XCTAssertNotNil(text.range(of: #"[0-2][0-9]:[0-5][0-9]"#, options: .regularExpression),
                            "The pickup row did not show a published time: \(text)")
            let evidence = XCTAttachment(string: "\(city)\n\(pickup.identifier)\n\(text)")
            evidence.name = "Upcoming pickup on Home"
            evidence.lifetime = .keepAlways
            add(evidence)
        }
        checkHomePickup()
        app.terminate()
        app.launch()
        checkHomePickup()
        let home = XCTAttachment(screenshot: app.screenshot())
        home.name = "Home after relaunch with the downloaded timetable"
        home.lifetime = .keepAlways
        add(home)
        if pickup.frame.minY > app.frame.height * 0.45 {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.78))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.35))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        let card = XCTAttachment(screenshot: app.screenshot())
        card.name = "Next pickup details on Home"
        card.lifetime = .keepAlways
        add(card)
    }

    func testPinnedHomeCanBrowseAndFilterTodaysPickups() throws {
        let live = ProcessInfo.processInfo.environment["ELISE_VERIFY_LIVE_TIMETABLE"] == "1"
        try XCTSkipUnless(live || ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Requires the staged regional fixture or live published timetable.")
        let app = XCUIApplication()
        // Launch-only public pins keep the device owner's stored home address intact.
        app.launchArguments = ["-language", "en", "-municipality", live ? "new-taipei" : "taipei",
                               "-district", "", "-home-municipality", live ? "new-taipei" : "taipei",
                               "-home-latitude", live ? "25.0137" : "25.033964",
                               "-home-longitude", live ? "121.4645" : "121.564472"]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 20))
        let browse = app.buttons["home-all-pickups"]
        app.revealInLeadingList(browse)
        XCTAssertTrue(browse.isHittable)
        browse.tap()
        let radius = app.buttons["nearby-distance"]
        XCTAssertTrue(radius.waitForExistence(timeout: 20))
        radius.tap()
        app.buttons["Unlimited"].tap()
        let sort = app.buttons["nearby-sort"]
        sort.tap()
        app.buttons["Distance from home"].tap()
        let walking = app.buttons["home-walking-estimates"]
        walking.tap()
        XCTAssertTrue(app.buttons["home-walking-current"].waitForExistence(timeout: 8))
        walking.tap()
        let anyPickup = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'upcoming-stop-'")).firstMatch
        XCTAssertTrue(anyPickup.waitForExistence(timeout: 45))
        let includePast = app.switches["nearby-show-past"]
        XCTAssertEqual(includePast.value as? String, "1")
        includePast.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(includePast.value as? String, "0")
        // Re-include past visits so this journey can run after the last truck.
        includePast.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        app.revealInLeadingList(anyPickup)
        XCTAssertTrue(anyPickup.isHittable)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "All pickups with unlimited distance and distance sorting"
        evidence.lifetime = .keepAlways
        add(evidence)
        let remind = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'home-stop-reminder-'")).firstMatch
        app.revealInLeadingList(remind)
        remind.tap()
        XCTAssertTrue(app.navigationBars["Pickup reminders"].waitForExistence(timeout: 8))
        app.buttons["Done"].tap()
    }

    func testFeaturedPickupCountdownAdvancesWhileHomeStaysOpen() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Requires the staged regional fixture.")
        let app = XCUIApplication()
        app.launchArguments = ["-language", "en", "-municipality", "taipei", "-district", "",
                               "-home-municipality", "taipei", "-home-latitude", "25.033964",
                               "-home-longitude", "121.564472", "-saved-stops", ""]
        app.launch()
        let pickup = app.buttons["upcoming-stop-journey-near-home"]
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 15))
        app.revealInLeadingList(pickup)
        XCTAssertTrue(pickup.isHittable)
        let initial = pickup.label
        XCTAssertTrue(initial.contains("Timetable"), initial)
        // At the last minute of the day the fixture is already inside its window.
        try XCTSkipIf(initial.contains("Within the scheduled window"), "Fixture pickup has already begun.")
        expectation(for: NSPredicate(format: "exists == TRUE AND label CONTAINS 'Timetable' AND label != %@", initial),
                    evaluatedWith: pickup)
        waitForExpectations(timeout: 75)
        let transition = XCTAttachment(string: initial + "\n" + pickup.label)
        transition.name = "Featured pickup before and after the Taiwan minute changed"
        transition.lifetime = .keepAlways
        add(transition)
    }

    func testPinnedHomeOffersWalkingDirectionsAndSaveAtThePickup() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Requires the staged regional fixture.")
        let app = XCUIApplication()
        app.launchArguments = ["-language", "en", "-municipality", "taipei", "-district", "",
                               "-home-municipality", "taipei", "-home-latitude", "25.033964",
                               "-home-longitude", "121.564472"]
        app.launch()
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 15))
        let browse = app.buttons["home-all-pickups"]
        app.revealInLeadingList(browse, maximumSwipes: 16)
        browse.tap()

        let estimates = app.buttons["home-walking-estimates"]
        XCTAssertTrue(estimates.waitForExistence(timeout: 10))
        estimates.tap()
        let origin = app.staticTexts["From home · straight-line estimate"]
        app.revealInLeadingList(origin, maximumSwipes: 8)
        XCTAssertTrue(origin.exists)
        let current = app.buttons["home-walking-current"]
        app.revealInLeadingList(current, maximumSwipes: 8)
        XCTAssertTrue(current.isHittable)

        let pickup = app.buttons["upcoming-stop-journey-near-home"]
        app.revealInLeadingList(pickup, maximumSwipes: 16)
        XCTAssertTrue(pickup.label.contains("23:59"))
        let directions = app.descendants(matching: .any).matching(identifier: "home-stop-directions-journey-near-home").firstMatch
        app.revealInLeadingList(directions, maximumSwipes: 8)
        XCTAssertTrue(directions.exists)
        let save = app.buttons["home-stop-save-journey-near-home"]
        app.revealInLeadingList(save, maximumSwipes: 16)
        let first = save.label
        XCTAssertTrue(first == "Save stop" || first == "Unsave stop")
        XCTAssertGreaterThanOrEqual(save.frame.height, 44)
        XCTAssertGreaterThan(save.frame.width, 84)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Pickup card with walking directions and direct actions"
        evidence.lifetime = .keepAlways
        add(evidence)
        save.tap()
        let changed = NSPredicate(format: "exists == TRUE AND label != %@", first)
        expectation(for: changed, evaluatedWith: save)
        waitForExpectations(timeout: 10)
        save.tap()
        expectation(for: NSPredicate(format: "exists == TRUE AND label == %@", first), evaluatedWith: save)
        waitForExpectations(timeout: 10)
    }

    func testHomePickupOpensFocusedTrackingMap() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Requires the staged regional fixture.")
        let app = XCUIApplication()
        app.launchArguments = ["-language", "en", "-municipality", "taipei", "-district", "",
                               "-home-municipality", "taipei", "-home-latitude", "25.033964",
                               "-home-longitude", "121.564472", "-saved-stops", ""]
        app.launch()
        let browse = app.buttons["home-all-pickups"]
        XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 15))
        app.revealInLeadingList(browse)
        browse.tap()
        let pickup = app.buttons["upcoming-stop-journey-near-home"]
        XCTAssertTrue(pickup.waitForExistence(timeout: 15))
        app.revealInLeadingList(pickup)
        pickup.tap()
        let tracking = app.descendants(matching: .any).matching(identifier: "pickup-tracking-map").firstMatch
        XCTAssertTrue(tracking.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Taipei home fixture"].exists)
        app.selectTab(.home)
        XCTAssertTrue(app.buttons["nearby-distance"].waitForExistence(timeout: 5))
        XCTAssertFalse(tracking.exists)
    }

    func testHomeServiceShortcutsAndSavedStopDetails() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_REGIONAL_FIXTURE"] == "1",
                          "Requires the staged regional fixture.")
        let app = XCUIApplication()
        app.launchArguments = ["-municipality", "taipei", "-district", "", "-saved-stops", "taipei:journey-address"]
        app.launch()
        let language = app.buttons["home-language"]
        XCTAssertTrue(language.waitForExistence(timeout: 12))
        let original = language.label
        language.tap()
        XCTAssertNotEqual(language.label, original)
        language.tap()
        XCTAssertEqual(language.label, original)
        let bulky = app.buttons["home-bulky"]
        app.revealInLeadingList(bulky)
        bulky.tap()
        XCTAssertTrue(app.buttons["service-municipality"].waitForExistence(timeout: 8))
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Done", "完成"])).firstMatch.tap()
        let saved = app.buttons["home-saved-stops"]
        for _ in 0..<6 where !saved.isHittable { app.swipeDown() }
        XCTAssertTrue(saved.isHittable)
        saved.tap()
        let stop = app.buttons["saved-stop-taipei-journey-address"]
        XCTAssertTrue(stop.waitForExistence(timeout: 8))
        XCTAssertTrue(stop.isHittable)
        XCTAssertTrue(stop.label.contains("Fixture route"))
        XCTAssertTrue(stop.label.contains("19:30"))
    }

    func testLocationDenialAndHomePointValidation() {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en"]
        app.launch()
        openHomeSettings("home-edit-location", in: app)

        let current = app.buttons["Use current location"]
        reveal(current, in: app)
        current.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let deny = springboard.buttons.matching(NSPredicate(format: "label IN %@", ["Don’t Allow", "Don't Allow", "不允許"])).firstMatch
        if deny.waitForExistence(timeout: 4) { deny.tap() }
        let unavailable = app.staticTexts["Location unavailable. Enter coordinates or choose a municipality."]
        reveal(unavailable, in: app)

        app.buttons["home-settings-done"].tap()
        openHomeSettings("home-locality", in: app)
        let municipality = app.buttons["service-municipality"]
        XCTAssertTrue(municipality.waitForExistence(timeout: 5))
        municipality.tap()
        let newTaipei = app.buttons["New Taipei City"].firstMatch
        XCTAssertTrue(newTaipei.waitForExistence(timeout: 5))
        newTaipei.tap()
        let selectedCity = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "New Taipei City"), object: municipality)
        XCTAssertEqual(XCTWaiter.wait(for: [selectedCity], timeout: 5), .completed)
        app.buttons["home-settings-done"].tap()
        openHomeSettings("home-edit-location", in: app)

        showCoordinates(in: app)
        replace(app.textFields["Latitude"], with: "25.033964", in: app)
        replace(app.textFields["Longitude"], with: "121.564472", in: app)
        let save = app.buttons["home-save"]
        reveal(save, in: app)
        save.tap()
        XCTAssertTrue(save.waitForNonExistence(timeout: 8))
        openHomeSettings("home-edit-location", in: app)
        showCoordinates(in: app)
        let remove = app.buttons["Remove home point"]
        reveal(remove, in: app)
        XCTAssertFalse(unavailable.exists)

        replace(app.textFields["Latitude"], with: "0", in: app)
        replace(app.textFields["Longitude"], with: "0", in: app)
        reveal(save, in: app)
        save.tap()
        reveal(app.staticTexts["Couldn’t confirm a Taiwan city or county here. Adjust the pin or coordinates."], in: app)

        app.terminate()
        app.launch()
        openHomeSettings("home-locality", in: app)
        XCTAssertTrue(municipality.waitForExistence(timeout: 5))
        XCTAssertEqual(municipality.value as? String, "Taipei City")
        XCTAssertEqual(app.buttons["service-district"].value as? String, "Xinyi District")
        app.buttons["home-settings-done"].tap()
        openHomeSettings("home-edit-location", in: app)
        showCoordinates(in: app)
        let latitude = app.textFields["Latitude"]
        let longitude = app.textFields["Longitude"]
        reveal(latitude, in: app)
        XCTAssertEqual(latitude.value as? String, "25.033964")
        reveal(longitude, in: app)
        XCTAssertEqual(longitude.value as? String, "121.564472")
        reveal(remove, in: app)
        remove.tap()
    }

    func testHomeMapDraftPersistsAfterConfirmation() {
        let language = ProcessInfo.processInfo.environment["ELISE_HOME_MAP_LANGUAGE"] ?? "en"
        func text(_ en: String, _ zh: String) -> String { language == "en" ? en : zh }
        let app = XCUIApplication()
        let base = ["-language", language]
        app.launchArguments = base + ["-home-latitude", "25.033964", "-home-longitude", "121.564472",
                                      "-home-municipality", "taipei"]
        app.launch()
        openHomeSettings("home-edit-location", in: app)
        let toggle = app.switches[text("Place a pin", "在地圖上選點")]
        reveal(toggle, in: app)
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.91, dy: 0.5)).tap()
        XCTAssertEqual(toggle.value as? String, "1")
        let map = app.descendants(matching: .any)["home-location-map"].firstMatch
        reveal(map, in: app)
        // The map can extend behind the pinned Save button in a short sheet.
        let save = app.buttons["home-save"]
        let frame = map.frame
        let visibleHeight = min(frame.height, save.frame.minY - frame.minY)
        XCTAssertGreaterThan(visibleHeight, 0)
        map.coordinate(withNormalizedOffset: CGVector(dx: 0.64, dy: 0.46 * visibleHeight / frame.height)).tap()

        showCoordinates(in: app)
        let longitude = app.textFields[text("Longitude", "經度")]
        reveal(longitude, in: app)
        let draft = longitude.value as? String
        XCTAssertNotEqual(draft, "121.564472")
        XCTAssertEqual(Double(draft ?? "") ?? 0, 121.564472, accuracy: 0.025)
        reveal(save, in: app)
        save.tap()
        let remove = app.buttons[text("Remove home point", "移除住家位置")]
        XCTAssertTrue(save.waitForNonExistence(timeout: 8))
        app.terminate()
        app.launchArguments = base
        app.launch()
        openHomeSettings("home-locality", in: app)
        let municipality = app.buttons["service-municipality"]
        XCTAssertTrue(municipality.waitForExistence(timeout: 5))
        XCTAssertEqual(municipality.value as? String, text("Taipei City", "臺北市"))
        app.buttons["home-settings-done"].tap()
        openHomeSettings("home-edit-location", in: app)
        showCoordinates(in: app)
        reveal(longitude, in: app)
        XCTAssertEqual(longitude.value as? String, draft)
        reveal(remove, in: app)
        remove.tap()
    }

    private func showCoordinates(in app: XCUIApplication) {
        let show = app.buttons["home-coordinate-toggle"]
        reveal(show, in: app, towardTop: true)
        show.tap()
    }

    private func openHomeSettings(_ id: String, in app: XCUIApplication) {
        let button = app.buttons[id]
        reveal(button, in: app, towardTop: id == "home-locality")
        // A partly visible row can be hittable while its center is under the floating tab bar.
        let tabs = app.tabBars.firstMatch
        if id == "home-edit-location", tabs.exists, tabs.frame.midY > app.frame.midY,
           tabs.frame.intersects(button.frame) {
            app.swipeUp(velocity: .slow)
            XCTAssertTrue(button.isHittable)
            XCTAssertFalse(tabs.frame.intersects(button.frame))
        }
        button.tap()
    }

    private func reveal(_ element: XCUIElement, in app: XCUIApplication, towardTop: Bool = false) {
        for _ in 0..<4 {
            if element.waitForExistence(timeout: 1), element.isHittable { return }
            if towardTop { app.swipeDown() } else { app.swipeUp() }
        }
        XCTAssertTrue(element.isHittable, "Could not reveal \(element)")
    }

    private func replace(_ field: XCUIElement, with text: String, in app: XCUIApplication) {
        reveal(field, in: app)
        field.tap()
        field.typeKey("a", modifierFlags: .command)
        field.typeText(text + "\n")
    }
}

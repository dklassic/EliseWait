import XCTest

final class PerformanceTests: XCTestCase {
    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["ELISE_MEASURE_PERFORMANCE"] == "1",
                          "Enable performance measurement on a release build")
        continueAfterFailure = false
    }

    func testColdHomeLaunch() {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        let options = XCTMeasureOptions()
        options.iterationCount = 5
        measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true), signpost("Sorting Open")], options: options) {
            app.launch()
            XCTAssertTrue(app.buttons["home-locality"].waitForExistence(timeout: 15))
            app.terminate()
        }
    }

    func testWarmSortingSearch() {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "taipei", "-district", ""]
        app.launch()
        app.selectTab(.sorting)
        let query = app.textFields["sorting-query"]
        app.revealInLeadingList(query)
        XCTAssertTrue(query.isHittable)
        query.tap()
        if let value = query.value as? String, value != query.placeholderValue, !value.isEmpty {
            query.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        query.typeText("sof")
        let sofa = app.buttons["sorting-result-sofa"]
        XCTAssertTrue(sofa.waitForExistence(timeout: 5))
        var complete = false
        measure(metrics: [signpost("Sorting Search")], options: repeatedInterval()) {
            query.tap()
            startMeasuring()
            query.typeText(complete ? XCUIKeyboardKey.delete.rawValue : "a")
            complete.toggle()
            XCTAssertEqual(query.value as? String, complete ? "sofa" : "sof")
            XCTAssertTrue(sofa.exists)
            stopMeasuring()
        }
    }

    func testCachedRegionalIndex() {
        let app = placesApp("taichung")
        measure(metrics: [signpost("Regional Index"), XCTMemoryMetric(application: app)], options: repeatedInterval()) {
            app.launch()
            startMeasuring()
            openPlaces(app)
            stopMeasuring()
            app.terminate()
        }
    }

    func testVisiblePlacesAfterMapPan() {
        let app = placesApp("taipei")
        app.launch()
        openPlaces(app)
        let toggle = app.buttons["places-map-toggle"]
        let scrollStart = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
        let scrollEnd = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55))
        let maxToggleY = app.frame.minY + app.frame.height * 0.55
        for _ in 0..<4 where !toggle.isHittable || toggle.frame.maxY > maxToggleY {
            scrollStart.press(forDuration: 0.05, thenDragTo: scrollEnd)
        }
        XCTAssertTrue(toggle.isHittable)
        XCTAssertLessThanOrEqual(toggle.frame.maxY, maxToggleY)
        toggle.tap()
        let map = app.staticTexts["Collection and recycling map"]
        XCTAssertTrue(map.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "place-result-")).firstMatch.exists)
        let viewport = app.frame
        let visibleMap = map.frame.intersection(viewport.insetBy(dx: 16, dy: 40))
        XCTAssertGreaterThan(visibleMap.height, 100, "Map frame: \(map.frame)")
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let left = origin.withOffset(CGVector(dx: visibleMap.minX + visibleMap.width * 0.25 - viewport.minX,
                                              dy: visibleMap.midY - viewport.minY))
        let right = origin.withOffset(CGVector(dx: visibleMap.minX + visibleMap.width * 0.75 - viewport.minX,
                                               dy: visibleMap.midY - viewport.minY))
        var panLeft = true
        measure(metrics: [signpost("Visible Places")]) {
            let start = panLeft ? right : left
            let end = panLeft ? left : right
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0)
            XCTAssertEqual(app.state, .runningForeground)
            panLeft.toggle()
        }
    }

    private func repeatedInterval() -> XCTMeasureOptions {
        let options = XCTMeasureOptions()
        options.iterationCount = 5
        options.invocationOptions = [.manuallyStart, .manuallyStop]
        return options
    }

    private func placesApp(_ area: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", area, "-district", ""]
        return app
    }

    private func openPlaces(_ app: XCUIApplication) {
        app.selectTab(.places)
        let result = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "place-result-")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 15), "Install the released region in the active edition")
    }

    private func signpost(_ name: String) -> XCTOSSignpostMetric {
        XCTOSSignpostMetric(subsystem: "tw.elisewait.app", category: "Performance", name: name)
    }
}

import XCTest

final class SortingJourneyTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testHomeCollectionSourcesOpenWithReviewDates() {
        let app = XCUIApplication()
        app.launchArguments += ["-language", "en", "-municipality", "yilan", "-district", ""]
        app.launch()
        let sources = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "day-sources-")).firstMatch
        // Home inserts the day summary above the pickup list after the edition opens.
        // Scrolling while it is loading can move the new disclosure offscreen.
        XCTAssertTrue(sources.waitForExistence(timeout: 20))
        app.revealInLeadingList(sources, maximumSwipes: 8)
        XCTAssertTrue(sources.isHittable)
        sources.tap()
        let checked = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Guide checked · ")).firstMatch
        XCTAssertTrue(checked.waitForExistence(timeout: 15))
        app.revealInLeadingList(checked)
        XCTAssertTrue(checked.isHittable)
        // SwiftUI exposes a Link inside a disclosure group as a button on some iOS versions.
        let source = NSPredicate(format: "identifier BEGINSWITH %@ AND label ENDSWITH %@", "day-sources-", "↗")
        let citation = app.links.matching(source).firstMatch
        let citationButton = app.buttons.matching(source).firstMatch
        XCTAssertTrue(citation.exists || citationButton.exists)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "Home collection details and source dates"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testAgendaStartsOnTaiwanDateOutsideTaiwan() {
        let language = ProcessInfo.processInfo.environment["ELISE_AUDIT_LANGUAGE"] ?? "en"
        let now = Date()
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = TimeZone(identifier: "Asia/Taipei")
        let taiwanDate = formatter.string(from: now)
        let zones = ["Etc/GMT+12", "Pacific/Kiritimati"]
        let zone = zones.first {
            formatter.timeZone = TimeZone(identifier: $0)
            return formatter.string(from: now) != taiwanDate
        }!
        let deviceDate = formatter.string(from: now)

        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launchEnvironment["TZ"] = zone
        app.launch()
        app.selectTab(.agenda)
        let firstDay = app.staticTexts.containing(NSPredicate(format: "label IN %@", [taiwanDate, deviceDate])).firstMatch
        XCTAssertTrue(firstDay.waitForExistence(timeout: 10))
        XCTAssertEqual(firstDay.label, taiwanDate, "The agenda must start on Taiwan’s date in \(zone)")
    }

    func testBundledSearchAndMunicipalHandoffs() {
        let app = XCUIApplication()
        app.launch()

        app.selectTab(.more)
        let language = control("sorting-language", in: app)
        language.tap()
        choose(app, "English")
        app.selectTab(.sorting)

        let field = app.textFields["sorting-query"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        let municipality = control("sorting-municipality", in: app)
        municipality.tap()
        choose(app, "Taipei City")

        field.tap()
        if let value = field.value as? String, value != field.placeholderValue, !value.isEmpty {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        field.typeText("bamboo shoot husk")

        let shell = control("sorting-result-bamboo-shoot-husk", in: app)
        shell.tap()
        XCTAssertTrue(app.staticTexts["Food scraps"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["share-item-guidance"].exists)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Municipal guidance")).firstMatch.exists)

        if !municipality.isHittable {
            let back = app.navigationBars.buttons.firstMatch
            XCTAssertTrue(back.exists)
            back.tap()
        }
        municipality.tap()
        choose(app, "New Taipei City")
        control("sorting-result-bamboo-shoot-husk", in: app).tap()
        XCTAssertTrue(app.staticTexts["General waste"].waitForExistence(timeout: 10))

        app.selectTab(.more)
        language.tap()
        choose(app, "繁體中文")
        app.selectTab(.sorting)
        if !app.buttons["share-item-guidance"].exists {
            control("sorting-result-bamboo-shoot-husk", in: app).tap()
        }
        XCTAssertTrue(app.staticTexts["一般垃圾"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.buttons["share-item-guidance"].label, "分享分類指引")
    }

    func testEligiblePickupActionOpensPlacesFromAnItem() throws {
        let app = XCUIApplication()
        let link = try XCTUnwrap(URL(string: "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/bamboo-shoot-husk?date=2026-12-05&lang=en"))
        app.open(link)
        XCTAssertTrue(app.staticTexts["Food scraps"].waitForExistence(timeout: 15))
        let action = app.buttons["item-next-pickup"].firstMatch
        app.revealInLeadingList(action)
        XCTAssertTrue(action.isHittable)
        action.tap()
        XCTAssertTrue(app.tabButton(.places).isSelected)
    }

    func testSortingAccessibility() throws {
        continueAfterFailure = true
        let language = ProcessInfo.processInfo.environment["ELISE_AUDIT_LANGUAGE"] ?? "en"
        let fullWidth = ProcessInfo.processInfo.environment["ELISE_AUDIT_FULL_WIDTH"] == "1"
        let app = XCUIApplication()
        app.launchArguments += ["-language", language, "-municipality", "taipei", "-district", ""]
        app.launch()

        app.selectTab(.sorting)
        let field = app.textFields["sorting-query"]
        app.revealInLeadingList(field)
        XCTAssertTrue(field.isHittable)
        if fullWidth {
            XCTAssertFalse(app.staticTexts[language == "en" ? "Choose an item" : "選擇物品"].exists)
        }
        try app.auditEliseWaitControls()

        field.tap()
        if let value = field.value as? String, value != field.placeholderValue, !value.isEmpty {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: value.count))
        }
        // Under simulator load, a single synthesized typing event can stop
        // partway through the query. Confirm the actual field value before
        // submitting, continuing only from a verified prefix.
        let term = "bamboo shoot husk"
        field.typeText(term)
        if let prefix = field.value as? String, !prefix.isEmpty,
           prefix != term, term.hasPrefix(prefix) {
            field.typeText(String(term.dropFirst(prefix.count)))
        }
        XCTAssertEqual(field.value as? String, term)
        field.typeText("\n")
        let result = app.buttons["sorting-result-bamboo-shoot-husk"]
        app.revealInLeadingList(result)
        XCTAssertTrue(result.isHittable)
        result.tap()
        XCTAssertTrue(app.staticTexts[language == "en" ? "Food scraps" : "廚餘"].waitForExistence(timeout: 10))
        if fullWidth {
            let title = app.staticTexts[language == "en" ? "Bamboo shoot husk" : "筍殼"]
            XCTAssertTrue(title.waitForExistence(timeout: 5))
            XCTAssertTrue(app.frame.contains(title.frame))
        }
        try app.auditEliseWaitControls()
    }

    private func control(_ id: String, in app: XCUIApplication) -> XCUIElement {
        let control = app.descendants(matching: .any).matching(identifier: id).firstMatch
        XCTAssertTrue(control.waitForExistence(timeout: 10), "Missing control \(id)")
        return control
    }

    private func choose(_ app: XCUIApplication, _ label: String) {
        let button = app.buttons[label].firstMatch
        if button.waitForExistence(timeout: 2) {
            button.tap()
        } else {
            let option = app.staticTexts[label].firstMatch
            XCTAssertTrue(option.waitForExistence(timeout: 5), "Missing option \(label)")
            option.tap()
        }
    }
}

enum AppTab: String {
    case home, sorting, places, agenda, more

    var labels: [String] {
        switch self {
        case .home: ["Home", "首頁"]
        case .sorting: ["Guide", "分類"]
        case .places: ["Places", "地點"]
        case .agenda: ["Agenda", "日程"]
        case .more: ["More", "更多"]
        }
    }
}

extension XCUIApplication {
    func tabButton(_ tab: AppTab) -> XCUIElement {
        let matcher = NSPredicate(format: "identifier == %@ OR label IN %@", "tab-" + tab.rawValue, tab.labels)
        let horizontal = tabBars.buttons.matching(matcher).firstMatch
        // iPhone Duo exposes vertical tabs through the system toolbar.
        if horizontal.exists { return horizontal }
        let side = toolbars.buttons.matching(matcher).firstMatch
        if side.exists { return side }
        // iPadOS exposes its floating tab strip outside the toolbar hierarchy.
        return descendants(matching: .any).matching(matcher).firstMatch
    }

    func selectTab(_ tab: AppTab, file: StaticString = #filePath, line: UInt = #line) {
        let button = tabButton(tab)
        XCTAssertTrue(button.waitForExistence(timeout: 10), "Missing tab \(tab.rawValue)", file: file, line: line)
        button.tap()
    }

    func revealInLeadingList(_ element: XCUIElement, maximumSwipes: Int = 5) {
        let start = coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.76))
        let end = coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.34))
        for _ in 0..<maximumSwipes {
            if element.exists && element.isHittable { return }
            start.press(forDuration: 0.05, thenDragTo: end)
        }
    }

    func auditEliseWaitControls() throws {
        var checks: XCUIAccessibilityAuditType = [.sufficientElementDescription, .hitRegion, .trait]
        if ProcessInfo.processInfo.environment["ELISE_AUDIT_TEXT_LAYOUT"] == "1" {
            checks.formUnion([.textClipped, .dynamicType])
        }
        try performAccessibilityAudit(for: checks)
    }
}

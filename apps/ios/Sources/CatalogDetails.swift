import SwiftUI

func publishedStatus(_ status: String, language: String) -> String {
  language == "en" ? ["可回收": "Recyclable", "不可回收": "Non-recyclable"][status] ?? status : status
}

func handoffAction(_ action: String, language: String) -> String {
  let titles = [
    "booking": ("預約清運", "Book collection"), "dropoff": ("官方交付指引", "Official handover guidance"),
    "consult": ("查詢交付單位", "Find the handoff service"),
    "components": ("分開交付", "Separate the components"),
    "stop": ("確認站點班次", "Check the schedule for your stop"),
    "unknown": ("收運日待確認", "Pickup day unverified"),
    "scheduled": ("收運日", "Collection days"), "condition": ("選擇物品狀況", "Choose the item condition"),
    "location": ("選擇所在地", "Choose your locality"),
  ]
  let title = titles[action] ?? ("官方清運服務", "City collection service")
  return language == "en" ? title.1 : title.0
}

func pickupDescription(_ pickup: PickupPlan, language: String) -> String {
  let en = language == "en"
  if pickup.partial { return en ? "Only published pickup days are shown." : "僅列出已公布收運日。" }
  if pickup.routeBased { return en ? "Collection varies by stop or route." : "各站點或路線的班次不同。" }
  return handoffAction(pickup.kind, language: language)
}

struct ConditionSummary: View {
  let edition: Edition?
  let context: Context
  let item: String
  let condition: String
  let language: String
  @State private var plan: PickupPlan?

  var body: some View {
    Group {
      if let plan {
        let weekday =
          language == "en"
          ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
          : ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
        Text(
          ([pickupDescription(plan, language: language)]
            + plan.days.compactMap { day in
              (1...7).contains(day) ? weekday[Int(day) - 1] : nil
            } + [plan.nextDate].compactMap { $0 }).joined(separator: " · ")
        ).font(.caption)
      }
    }.task(id: [
      context.area, context.date, context.district ?? "", context.village ?? "", item, condition,
    ]) {
      let result = await Task.detached {
        try? edition?.guidance(item: item, context: context, condition: condition).pickup
      }.value
      if !Task.isCancelled { plan = result }
    }
  }
}

struct ItemComparison: View {
  let edition: Edition
  let context: Context
  let detail: ItemGuidance
  let condition: String?
  let language: String
  let onSelect: (String) -> Void
  @State private var expanded = false
  @State private var photoExamples: [MunicipalPhotoExamples] = []
  @State private var comparison: Comparison?
  private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
  private func local(_ text: BilingualText) -> String { t(text.zh, text.en) }
  private var needsSuggestion: Bool {
    detail.handoffs.isEmpty || detail.handoffs.allSatisfy { $0.basis == "local-confirmation" }
  }

  var body: some View {
    Section {
      if needsSuggestion, let comparison, let stream = comparison.consensus {
        WasteText(
          t(
            "其他有指引的縣市均採此分類。交付前請洽當地清潔隊。",
            "Other municipalities with guidance agree. Confirm with your local cleaning team before disposal."
          ) + " (\(comparison.count))")
        WasteText(WasteKind(stream: stream)?.label(language: language) ?? stream, stream: stream)
      }
      ForEach(photoExamples, id: \.area) { example in
        VStack(alignment: .leading) {
          Text(t("物品辨識參考 · ", "Identification example · ") + local(example.name)).font(.headline)
          MunicipalPhotos(
            photos: example.photos, itemName: local(detail.item.name), city: local(example.name),
            language: language)
        }
      }
      DisclosureGroup(
        t("其他縣市如何分類這項物品", "How other municipalities sort this item"), isExpanded: $expanded
      ) {
        if let comparison {
          if comparison.examples.isEmpty {
            Text(t("其他縣市尚無此品項的指引。", "No other municipal item guidance is available."))
          }
          ForEach(comparison.examples, id: \.area) { example in
            VStack(alignment: .leading, spacing: 6) {
              Text(local(example.name)).font(.headline)
              ForEach(example.handoffs.indices, id: \.self) { i in
                let row = example.handoffs[i]
                if let status = row.officialStatus {
                  Text(
                    publishedStatus(status, language: language)
                      + (row.officialCategory.map { " · " + local($0) } ?? ""))
                } else {
                  WasteText(
                    WasteKind(stream: row.stream)?.label(language: language) ?? row.stream,
                    stream: row.stream)
                }
                WasteText(local(row.instructions))
                if let source = row.evidenceUrls.first, let url = URL(string: source) {
                  Link(t("官方依據", "Official guidance"), destination: url)
                }
              }
              Button(t("查看適用地區與條件", "See applicable locations and conditions")) {
                onSelect(example.area)
              }
            }
          }
        } else {
          ProgressView()
        }
      }
    }.task(id: [context.area, context.date, detail.item.id, String(detail.handoffs.count)]) {
      let id = detail.item.id
      let includeLocal = detail.handoffs.count != 1
      let photos = await Task.detached(priority: .utility) {
        try? edition.photoExamples(context: context, item: id, includeLocal: includeLocal)
      }.value
      if !Task.isCancelled { photoExamples = photos ?? [] }
    }.task(id: [
      context.area, context.date, detail.item.id, condition ?? "",
      String(expanded || needsSuggestion),
    ]) {
      guard expanded || needsSuggestion else {
        comparison = nil
        return
      }
      let id = detail.item.id
      let result = await Task.detached(priority: .utility) {
        try? edition.compareItem(context: context, item: id, condition: condition)
      }.value
      if !Task.isCancelled { comparison = result }
    }
  }
}

func sourceTopic(_ topic: String, language: String) -> String {
  let labels = [
    "rules": ("分類標準", "Sorting rules"), "calendars": ("收運時程", "Collection schedules"),
    "bulky": ("大型廢棄物", "Bulky waste"), "dataset": ("資料集", "Datasets"),
    "directory": ("地方服務", "Local services"),
  ]
  guard let pair = labels[topic] else { return topic }
  return language == "en" ? pair.1 : pair.0
}

func snapshotURL(_ filename: String) -> URL? {
  guard !filename.isEmpty,
    filename.range(of: "^[A-Za-z0-9_-]+[.]json$", options: .regularExpression) != nil
  else { return nil }
  return URL(string: "https://elise-wait.chosenconcept.workers.dev/data/snapshots/")?
    .appendingPathComponent(filename)
}

struct SourceCredits: View {
  let edition: Edition
  let language: String
  let select: (String) -> Void
  @State private var credits: [[String]] = []
  @State private var readingLanguage = ""
  @State private var readings: [RegionalReading] = []
  private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }

  var body: some View {
    DisclosureGroup(t("資料授權與讀音來源", "Data licenses and reading sources")) {
      ForEach(credits.indices, id: \.self) { i in
        let row = credits[i]
        if row.count == 3, let url = URL(string: row[2]) {
          Link(destination: url) { WasteText(row[language == "en" ? 1 : 0]) }
        }
      }
      Picker(t("已核對的讀音", "Verified readings"), selection: $readingLanguage) {
        Text(t("選擇語言", "Choose a language")).tag("")
        Text(t("台語", "Taiwanese")).tag("taiwanese")
        Text(t("客語", "Hakka")).tag("hakka")
      }
      if !readingLanguage.isEmpty { Text("\(readings.count) " + t("個品項", "items")) }
      ForEach(readings, id: \.item.id) { row in
        Button {
          select(row.item.id)
        } label: {
          VStack(alignment: .leading) {
            WasteText(t(row.item.name.zh, row.item.name.en))
            Text(row.readings).font(.caption)
          }
        }
      }
    }.task {
      if let bundle = Bundle.main.url(forResource: "sorting", withExtension: nil),
        let data = try? Data(contentsOf: bundle.appendingPathComponent("credits.json"))
      {
        credits = (try? JSONDecoder().decode([[String]].self, from: data)) ?? []
      }
    }.task(id: readingLanguage) {
      let selectedLanguage = readingLanguage
      let result = await Task.detached { edition.regionalReadings(language: selectedLanguage) }
        .value
      if !Task.isCancelled { readings = result }
    }
  }
}

struct MunicipalPhotos: View {
  let photos: [ReferencePhoto]
  let itemName: String
  let city: String
  let language: String

  var body: some View {
    if !photos.isEmpty {
      ForEach(photos.indices, id: \.self) { index in
        let photo = photos[index]
        let original = photo.publisherName.flatMap { $0.isEmpty ? nil : $0 }
        let name =
          original.map { $0 == itemName ? itemName : itemName + " (" + $0 + ")" } ?? itemName
        let number = photos.count > 1 ? " \(index + 1)" : ""
        let alt =
          language == "en"
          ? "Municipal reference photo of " + name + number : name + "的市府參考照片" + number
        if let value = photo.inlineUrl, let url = URL(string: value), url.scheme == "https" {
          AsyncImage(url: url) { image in
            image.resizable().scaledToFit().accessibilityLabel(alt)
          } placeholder: {
            EmptyView()
          }
          .frame(maxHeight: 240)
        }
        if let url = URL(string: photo.photoUrl), url.scheme == "https" {
          let action =
            (photo.sourcePage
              ? (language == "en" ? "View the illustrated municipal guide" : "查看官方圖文指引")
              : (language == "en" ? "Open city reference photo" : "查看市府參考照片")) + number
          Link(destination: url) { WasteText((original ?? itemName) + " · " + action) }
            .accessibilityLabel(action + " · " + name)
        }
      }
      WasteText(
        language == "en"
          ? "Reference images from " + city + " environmental authorities" : city + "環保單位圖文資料"
      )
      .font(.footnote)
    }
  }
}

struct CatalogCitations: View {
  let release: Release?
  let urls: [String]
  let language: String
  @State private var shown = false
  @State private var records: [PublishedSource] = []
  private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }

  var body: some View {
    if !urls.isEmpty {
      DisclosureGroup(t("資料來源與查核日期", "Sources and verification dates"), isExpanded: $shown) {
        ForEach(urls, id: \.self) { value in
          if let url = URL(string: value), url.scheme == "https" {
            let source = records.first { $0.url == value }
            Link(destination: url) { WasteText(source?.title ?? url.host ?? value) }
            if let date = source?.checked {
              Text(t("指南查核", "Guide checked") + " · " + date).font(.caption)
            }
            if let date = source?.adopted {
              Text(t("指南更新", "Guide updated") + " · " + date).font(.caption)
            }
            if let date = source?.publisherUpdated {
              Text(t("來源更新", "Publisher updated") + " · " + date).font(.caption)
            }
          }
        }
      }.task(id: [String(shown), release?.id() ?? ""] + urls) {
        guard shown else { return }
        let result = await Task.detached(priority: .utility) {
          if let release, let entries = try? release.sourceDetails(urls: urls) { return entries }
          guard let dir = Bundle.main.url(forResource: "sorting", withExtension: nil),
            let data = try? Data(contentsOf: dir.appendingPathComponent("source-records.json"))
          else { return [] as [PublishedSource] }
          return (try? publishedSourceDetails(data: data, urls: urls)) ?? []
        }.value
        if !Task.isCancelled { records = result }
      }
    }
  }
}

struct CatalogDayContext: View {
  let edition: Edition
  let context: Context
  let plan: PickupPlan
  let language: String
  @State private var day: AgendaDay?

  var body: some View {
    Group {
      if plan.routeBased, let scope = day?.scope {
        WasteText(language == "en" ? scope.en : scope.zh)
      }
      if plan.notice != nil, let source = day?.primarySource, let url = URL(string: source),
        url.scheme == "https"
      {
        Link(language == "en" ? "Official schedule notice" : "官方調整公告", destination: url)
      }
    }.task(id: [context.area, context.date, context.district ?? "", context.village ?? ""]) {
      let result = await Task.detached(priority: .utility) {
        try? edition.agenda(context: context).first
      }.value
      if !Task.isCancelled { day = result }
    }
  }
}

import SwiftUI
import UIKit

enum WasteKind: String, CaseIterable {
    case general, recycling, food, bulky

    init?(stream: String) {
        self.init(rawValue: stream == "garbage" ? "general" : stream)
    }

    func label(language: String) -> String {
        switch self {
        case .general: language == "en" ? "General waste" : "一般垃圾"
        case .recycling: language == "en" ? "Recycling" : "資源回收"
        case .food: language == "en" ? "Food scraps" : "廚餘"
        case .bulky: language == "en" ? "Bulky items" : "大型廢棄物"
        }
    }

    // The light values and template artwork are shared with the web waste-type labels.
    func colors(_ scheme: ColorScheme) -> (ink: UIColor, surface: UIColor) {
        let values: (Int, Int)
        switch (self, scheme == .dark) {
        case (.general, false): values = (0x3D5C62, 0xE5E9ED)
        case (.recycling, false): values = (0x306241, 0xE1ECD6)
        case (.food, false): values = (0x824719, 0xF6E4C4)
        case (.bulky, false): values = (0x694674, 0xECE3EE)
        case (.general, true): values = (0xC1DAE0, 0x22353A)
        case (.recycling, true): values = (0xC0DEB8, 0x233A2B)
        case (.food, true): values = (0xF4CF9D, 0x432D1C)
        case (.bulky, true): values = (0xDEC2E5, 0x392C40)
        }
        func color(_ rgb: Int) -> UIColor {
            UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                    blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
        return (color(values.0), color(values.1))
    }
}

struct WasteRun: Equatable {
    let text: String
    let kind: WasteKind?

    // ASCII word boundaries match JavaScript even when English and Han text are adjacent.
    private static let mentions = try! NSRegularExpression(pattern: [
        #"(不可回收(?:物品|物)?|一般垃圾|普通垃圾|(?<![A-Za-z0-9_])(?:general|ordinary|residual|non-recyclable) (?:waste|garbage|trash|refuse)(?![A-Za-z0-9_]))"#,
        #"(資源回收(?:物|類)?|資源垃圾|可回收物|回收物|回收分類|(?<![A-Za-z0-9_])(?:recycling|recyclables|recyclable materials)(?![A-Za-z0-9_]))"#,
        #"((?:生熟|生|熟|養豬|堆肥)?廚餘|厨餘|(?<![A-Za-z0-9_])(?:food|kitchen) (?:scraps?|waste)(?![A-Za-z0-9_]))"#,
        #"((?:大型|巨大)(?:廢棄物|垃圾)|(?<![A-Za-z0-9_])bulky (?:waste|items?|pickup|collection|refuse)(?![A-Za-z0-9_]))"#
    ].joined(separator: "|"), options: .caseInsensitive)

    static func parse(_ text: String, stream: String? = nil) -> [Self] {
        if let stream { return [Self(text: text, kind: WasteKind(stream: stream))] }
        let source = text as NSString
        var result = [Self]()
        var start = 0
        for match in mentions.matches(in: text, range: NSRange(location: 0, length: source.length)) {
            if start < match.range.location {
                result.append(Self(text: source.substring(with: NSRange(location: start, length: match.range.location - start)), kind: nil))
            }
            let index = (1..<match.numberOfRanges).first { match.range(at: $0).location != NSNotFound }!
            result.append(Self(text: source.substring(with: match.range), kind: WasteKind.allCases[index - 1]))
            start = NSMaxRange(match.range)
        }
        if start < source.length { result.append(Self(text: source.substring(from: start), kind: nil)) }
        return result
    }
}

struct WasteText: View {
    let text: String
    private let runs: [WasteRun]
    @Environment(\.colorScheme) private var scheme
    @Environment(\.displayScale) private var displayScale
    @ScaledMetric(relativeTo: .body) private var iconSize: CGFloat = 15
    private static let glyphs = NSCache<NSString, UIImage>()

    init(_ text: String, stream: String? = nil) {
        self.text = text
        self.runs = WasteRun.parse(text, stream: stream)
    }

    // Taipei's collection instructions use dotted weekday lists. Keep the printed source intact.
    static func spokenLabel(_ text: String) -> String {
        guard text.contains("每周") || text.contains("每週") else { return text }
        return text.replacing(#/每[周週]([1-7](?:\.[1-7])+)(?=交[由給])/#) { match in
            let weekdays = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
            let days = match.1.compactMap(\.wholeNumberValue).map { weekdays[$0 - 1] }
            return "每" + days.joined(separator: "、")
        }
    }

    // Use a text attachment so material labels wrap with the original sentence and scale with Dynamic Type.
    private func glyph(_ kind: WasteKind, ink: UIColor, surface: UIColor) -> Image {
        let cacheKey = "\(kind.rawValue)-\(scheme == .dark)-\(iconSize)-\(displayScale)" as NSString
        if let saved = Self.glyphs.object(forKey: cacheKey) { return Image(uiImage: saved) }
        let inset = iconSize * 0.12
        let rect = CGRect(x: 0, y: 0, width: iconSize + inset * 2, height: iconSize)
        let format = UIGraphicsImageRendererFormat()
        format.scale = displayScale
        let image = UIGraphicsImageRenderer(size: rect.size, format: format).image { context in
            surface.setFill()
            context.fill(rect)
            UIImage(named: "waste-" + kind.rawValue)?.withTintColor(ink, renderingMode: .alwaysOriginal)
                .draw(in: CGRect(x: inset, y: 0, width: iconSize, height: iconSize))
        }.withRenderingMode(.alwaysOriginal)
        Self.glyphs.setObject(image, forKey: cacheKey)
        return Image(uiImage: image)
    }

    var body: some View {
        runs.reduce(Text(verbatim: "")) { line, run in
            guard let kind = run.kind else { return line + Text(verbatim: run.text) }
            let colors = kind.colors(scheme)
            // A word joiner keeps the text attachment with the first word when the sentence wraps.
            var label = AttributedString("\u{2060}" + run.text)
            label.foregroundColor = Color(uiColor: colors.ink)
            label.backgroundColor = Color(uiColor: colors.surface)
            return line + Text(glyph(kind, ink: colors.ink, surface: colors.surface)).baselineOffset(-1) + Text(label)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityLabel(Text(verbatim: Self.spokenLabel(text)))
    }
}

struct WasteOption: Identifiable {
    let id: String
    let label: String
    let stream: String?
    let enabled: Bool

    init(_ id: String, _ label: String, stream: String? = nil, enabled: Bool = true) {
        self.id = id; self.label = label; self.stream = stream; self.enabled = enabled
    }
}

// A native popover keeps the material artwork visible in the selected value and in each choice.
struct WastePicker: View {
    let title: String
    let options: [WasteOption]
    @Binding var selection: String
    @State private var expanded = false

    var body: some View {
        let current = options.first { $0.id == selection }
        Button { expanded = true } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    Text(verbatim: title).fixedSize()
                    Spacer(minLength: 4)
                    if let current { WasteText(current.label, stream: current.stream).fixedSize().foregroundStyle(.tint) }
                    Image(systemName: "chevron.up.chevron.down").font(.caption).accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: title).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                    HStack {
                        if let current { WasteText(current.label, stream: current.stream).foregroundStyle(.tint) }
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").font(.caption).accessibilityHidden(true)
                    }
                }
            }.frame(minHeight: 44, alignment: .leading)
        }
        .accessibilityLabel(title)
        .accessibilityValue(current?.label ?? "")
        .popover(isPresented: $expanded) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(options) { option in
                        Button {
                            selection = option.id
                            expanded = false
                        } label: {
                            HStack {
                                WasteText(option.label, stream: option.stream)
                                Spacer()
                                if selection == option.id { Image(systemName: "checkmark").accessibilityHidden(true) }
                            }.frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
                        }
                        .disabled(!option.enabled)
                        .accessibilityLabel(option.label)
                        .accessibilityAddTraits(selection == option.id ? .isSelected : [])
                    }
                }.padding()
            }
            .frame(idealWidth: 300, idealHeight: min(430, CGFloat(options.count) * 54 + 32))
            .presentationCompactAdaptation(.popover)
            .accessibilityAction(.escape) { expanded = false }
        }
    }
}

/// Lay out complete material labels before wrapping to the next line. A single
/// label that exceeds the available width can still wrap at accessibility sizes.
struct MaterialRowLayout: Layout {
    var spacing: CGFloat = 6
    var rowSpacing: CGFloat = 4

    private func arrange(_ subviews: Subviews, width: CGFloat) -> (CGSize, [CGRect]) {
        var frames: [CGRect] = []
        var nextX: CGFloat = 0
        var top: CGFloat = 0
        var rowHeight: CGFloat = 0
        var usedWidth: CGFloat = 0
        for child in subviews {
            let ideal = child.sizeThatFits(.unspecified)
            let size = ideal.width > width
                ? child.sizeThatFits(ProposedViewSize(width: width, height: nil)) : ideal
            if nextX > 0, nextX + size.width > width {
                nextX = 0
                top += rowHeight + rowSpacing
                rowHeight = 0
            }
            let frame = CGRect(origin: CGPoint(x: nextX, y: top), size: size)
            frames.append(frame)
            usedWidth = max(usedWidth, frame.maxX)
            rowHeight = max(rowHeight, size.height)
            nextX = frame.maxX + spacing
        }
        return (CGSize(width: usedWidth, height: top + rowHeight), frames)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(subviews, width: proposal.width ?? .infinity).0
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = arrange(subviews, width: bounds.width).1
        for (view, frame) in zip(subviews, frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                       anchor: .topLeading, proposal: ProposedViewSize(frame.size))
        }
    }
}

struct MaterialChips: View {
    let streams: [String]

    init(streams: [String], label: @escaping (String) -> String) {
        // Keep the same order across Home, visit detail, Agenda and reminder views.
        let order = WasteKind.allCases
        self.streams = streams.sorted {
            let left = WasteKind(stream: $0).flatMap { order.firstIndex(of: $0) } ?? order.count
            let right = WasteKind(stream: $1).flatMap { order.firstIndex(of: $0) } ?? order.count
            return left < right
        }
        self.label = label
    }
    let label: (String) -> String
    @Environment(\.colorScheme) private var scheme
    @ScaledMetric(relativeTo: .body) private var glyphSize: CGFloat = 15

    var body: some View {
        MaterialRowLayout {
            ForEach(Array(streams.enumerated()), id: \.offset) { _, stream in
                if let kind = WasteKind(stream: stream) {
                    let colors = kind.colors(scheme)
                    HStack(alignment: .firstTextBaseline, spacing: 3) {
                        Image("waste-" + kind.rawValue)
                            .renderingMode(.template).resizable().scaledToFit()
                            .frame(width: glyphSize, height: glyphSize)
                            .alignmentGuide(.firstTextBaseline) { dims in dims[.bottom] - glyphSize * 0.1 }
                            .accessibilityHidden(true)
                        Text(verbatim: label(stream)).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .foregroundStyle(Color(uiColor: colors.ink))
                    .background(Color(uiColor: colors.surface), in: RoundedRectangle(cornerRadius: 4))
                } else {
                    Text(verbatim: label(stream)).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: streams.map(label).joined(separator: " · ")))
        .accessibilityAddTraits(.isStaticText)
    }
}

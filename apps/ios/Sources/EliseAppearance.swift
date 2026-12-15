import SwiftUI

enum EliseAppearance {
    static let mast = Color(red: 23/255, green: 77/255, blue: 57/255)
    static let mastInk = Color(red: 242/255, green: 248/255, blue: 221/255)
    static let brand = Color(red: 21/255, green: 93/255, blue: 68/255)

    static let paper = adaptive(light: 0xfaf9f4, dark: 0x141d18)
    static let surface = adaptive(light: 0xfffefa, dark: 0x1a251e)
    static let tintedSurface = adaptive(light: 0xf0f4e9, dark: 0x213026)
    static let line = adaptive(light: 0xd6dcd0, dark: 0x3e5142)
    static let accent = adaptive(light: 0x155d44, dark: 0xa6dbba)
    static let onAccent = adaptive(light: 0xffffff, dark: 0x123b2b)

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((rgb >> 16) & 255) / 255,
                           green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }

    struct Wordmark: View {
        var body: some View {
            HStack(spacing: 6) {
                Image("waste-recycling").renderingMode(.template).resizable().scaledToFit()
                    .padding(5).frame(width: 27, height: 27)
                    .foregroundStyle(EliseAppearance.mastInk)
                    .background(EliseAppearance.brand, in: RoundedRectangle(cornerRadius: 6))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text("愛麗絲，小等一下！").font(.caption.bold())
                    Text("Elise, Wait!").font(.caption2.weight(.semibold))
                }
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// Use the space assigned to this tab, including when the window changes
/// size without changing its horizontal size class.
struct ReadingColumns {
    let width: CGFloat
    let type: DynamicTypeSize

    var leadingWidth: CGFloat? {
        guard !type.isAccessibilitySize else { return nil }
        let minimum: CGFloat = switch type {
        case .xLarge: 720
        case .xxLarge: 840
        case .xxxLarge: 960
        default: 650
        }
        guard width >= minimum else { return nil }
        return min(460, max(300, (width * 0.42).rounded()))
    }
}

/// Selection and filters live in the enclosing screen so changing between
/// one and two columns can't reset a search, date or navigation path.
struct ReadingPanes<Leading: View, Detail: View, Compact: View>: View {
    @Environment(\.dynamicTypeSize) private var type
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let detail: () -> Detail
    @ViewBuilder let compact: () -> Compact

    var body: some View {
        // Accessibility text always uses the full-width navigation stack.
        if type.isAccessibilitySize {
            compact()
        } else {
            GeometryReader { proxy in
                if let width = ReadingColumns(width: proxy.size.width, type: type).leadingWidth {
                    HStack(spacing: 0) {
                        leading().frame(width: width)
                        Divider()
                        detail().frame(maxWidth: .infinity)
                    }
                } else {
                    compact()
                }
            }
        }
    }
}

struct EliseChoice: View {
    let option: WasteOption
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            WasteText(option.label, stream: option.stream)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(selected && option.stream == nil ? EliseAppearance.onAccent : .primary)
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
                .fixedSize(horizontal: false, vertical: true)
                .background(selected ? EliseAppearance.accent : EliseAppearance.surface, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(EliseAppearance.line))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A main action stays legible in dark mode and grows with Dynamic Type.
struct EliseActionStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 46)
            .foregroundStyle(primary ? EliseAppearance.onAccent : EliseAppearance.accent)
            .background(primary ? EliseAppearance.accent : EliseAppearance.surface,
                        in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(primary ? .clear : EliseAppearance.line))
            .contentShape(Rectangle())
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}

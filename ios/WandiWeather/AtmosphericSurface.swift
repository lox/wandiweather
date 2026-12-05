import SwiftUI
import UIKit

/// Derived surface tokens for the Atmospheric Canvas layout so every card, hairline,
/// and sticky bar stays legible across all 40+ light watercolor-paper and dark alpine palettes.
struct AtmosphericTheme: Sendable {
    let palette: WidgetPalette
    let isDark: Bool

    init(palette: WidgetPalette) {
        self.palette = palette
        self.isDark = palette.isDarkSurface
    }

    var colorScheme: ColorScheme { isDark ? .dark : .light }
    var primaryText: Color { isDark ? Color(hex: "#f8fafc") : palette.textColor }
    var secondaryText: Color { isDark ? Color.white.opacity(0.68) : palette.textMutedColor }
    var hairline: Color { isDark ? Color.white.opacity(0.12) : palette.textColor.opacity(0.10) }
    var trackFill: Color { isDark ? Color.white.opacity(0.15) : palette.textColor.opacity(0.10) }
    var glassTint: Color { isDark ? palette.cardColor.opacity(0.46) : Color.white.opacity(0.58) }
    var rimTop: Color { isDark ? Color.white.opacity(0.24) : Color.white.opacity(0.92) }
    var rimBottom: Color { isDark ? Color.white.opacity(0.05) : palette.textColor.opacity(0.08) }
    var stickyBarTint: Color { isDark ? palette.backgroundColor.opacity(0.76) : palette.backgroundColor.opacity(0.80) }
}

/// Full-bleed Wandiligong watercolor valley backdrop that dissolves seamlessly into
/// the palette's atmospheric canvas and subtly blurs/scales as content scrolls.
struct AtmosphericCanvasBackdrop: View {
    let imageData: Data?
    let theme: AtmosphericTheme
    var scrollProgress: CGFloat = 0
    var ambientBlur: CGFloat = 0

    var body: some View {
        let clamped = min(1, max(0, scrollProgress))
        let blurRadius = ambientBlur + clamped * 12
        let scale = 1.0 + clamped * 0.06 + (ambientBlur > 0 ? 0.05 : 0)

        GeometryReader { geo in
            let artHeight = max(420, geo.size.height * 0.56)
            ZStack(alignment: .top) {
                theme.palette.backgroundColor

                Group {
                    if let imageData, let uiImage = UIImage(data: imageData) {
                        Image(uiImage: uiImage)
                            .resizable()
                            .aspectRatio(contentMode: .fill)
                    } else {
                        LinearGradient(
                            colors: [
                                theme.palette.accentColor.opacity(theme.isDark ? 0.45 : 0.65),
                                theme.palette.backgroundColor
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    }
                }
                .frame(width: geo.size.width, height: artHeight)
                .scaleEffect(scale, anchor: .top)
                .blur(radius: blurRadius)
                .clipped()

                // Sky legibility scrim + soft dissolve into the atmospheric canvas
                LinearGradient(
                    stops: [
                        .init(color: Color.black.opacity(theme.isDark ? 0.34 : 0.24), location: 0.00),
                        .init(color: Color.black.opacity(theme.isDark ? 0.16 : 0.14), location: 0.22),
                        .init(color: Color.black.opacity(theme.isDark ? 0.30 : 0.28), location: 0.36),
                        .init(color: theme.palette.backgroundColor.opacity(0.86), location: 0.50),
                        .init(color: theme.palette.backgroundColor, location: 0.62)
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            }
        }
        .ignoresSafeArea()
    }
}

/// Liquid Glass-style translucent card surface with a specular top hairline rim.
struct AtmosphericGlassCardModifier: ViewModifier {
    let theme: AtmosphericTheme
    let cornerRadius: CGFloat
    let accentBorder: Color?

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    shape.fill(theme.glassTint)
                }
            }
            .overlay {
                if let accentBorder {
                    shape.strokeBorder(accentBorder.opacity(0.55), lineWidth: 1)
                } else {
                    shape.strokeBorder(
                        LinearGradient(
                            colors: [theme.rimTop, theme.rimBottom],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
                }
            }
            .shadow(color: Color.black.opacity(theme.isDark ? 0.20 : 0.07), radius: 14, y: 6)
    }
}

extension View {
    func atmosphericGlassCard(
        theme: AtmosphericTheme,
        cornerRadius: CGFloat = 22,
        accentBorder: Color? = nil
    ) -> some View {
        modifier(AtmosphericGlassCardModifier(theme: theme, cornerRadius: cornerRadius, accentBorder: accentBorder))
    }
}

/// Circular translucent glass button for floating toolbars over watercolor artwork.
struct AtmosphericGlassCircleButton: View {
    let systemImage: String
    let accessibilityLabel: String
    var isLightBar: Bool = false
    var isSpinning: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if isSpinning {
                    ProgressView()
                        .controlSize(.small)
                        .tint(isLightBar ? Color(hex: "#162030") : .white)
                } else {
                    Image(systemName: systemImage)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isLightBar ? Color(hex: "#162030") : .white)
                }
            }
            .frame(width: 36, height: 36)
            .background {
                ZStack {
                    Circle().fill(.ultraThinMaterial)
                    Circle().fill(isLightBar ? Color.white.opacity(0.55) : Color.black.opacity(0.26))
                }
            }
            .overlay {
                Circle().strokeBorder(
                    isLightBar ? Color.black.opacity(0.08) : Color.white.opacity(0.28),
                    lineWidth: 0.75
                )
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel)
    }
}

/// Wrapping horizontal layout that centers each row of status capsules so multiple
/// emergency, fire, UV, or inversion pills never clip off-screen.
struct CenteredFlowLayout: Layout {
    var horizontalSpacing: CGFloat = 7
    var verticalSpacing: CGFloat = 7

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = makeRows(maxWidth: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.enumerated().reduce(CGFloat(0)) { total, pair in
            total + pair.element.height + (pair.offset > 0 ? verticalSpacing : 0)
        }
        let width = proposal.width ?? rows.map(\.width).max() ?? 0
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let rows = makeRows(maxWidth: bounds.width, subviews: subviews)
        var y = bounds.minY
        for row in rows {
            var x = bounds.minX + max(0, (bounds.width - row.width) / 2)
            for item in row.items {
                item.subview.place(
                    at: CGPoint(x: x, y: y + (row.height - item.size.height) / 2),
                    proposal: ProposedViewSize(item.size)
                )
                x += item.size.width + horizontalSpacing
            }
            y += row.height + verticalSpacing
        }
    }

    private struct Row {
        var items: [(subview: LayoutSubview, size: CGSize)] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func makeRows(maxWidth: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row()

        for subview in subviews {
            let size = subview.sizeThatFits(ProposedViewSize(width: maxWidth, height: nil))
            let addedWidth = current.items.isEmpty ? size.width : horizontalSpacing + size.width
            if !current.items.isEmpty && current.width + addedWidth > maxWidth {
                rows.append(current)
                current = Row(items: [(subview, size)], width: size.width, height: size.height)
            } else {
                current.items.append((subview, size))
                current.width += addedWidth
                current.height = max(current.height, size.height)
            }
        }
        if !current.items.isEmpty {
            rows.append(current)
        }
        return rows
    }
}

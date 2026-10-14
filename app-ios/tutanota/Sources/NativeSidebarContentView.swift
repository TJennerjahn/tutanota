import TutanotaSharedFramework
import UIKit

struct NativeSidebarAction: Decodable, Equatable {
	let id: String
	let label: String
	let icon: String?
	let close: Bool
}

struct NativeSidebarRow: Decodable, Equatable {
	let id: String
	let kind: String?
	let label: String
	let subtitle: String?
	let icon: String?
	let iconColor: String?
	let statusIcon: String?
	let statusLabel: String?
	let selected: Bool?
	let disabled: Bool?
	let badge: Int?
	let indent: Int?
	let previousRows: Int?
	let lastSibling: Bool?
	let selectedPath: Bool?
	let expanded: Bool?
	let checked: Bool?
	let bold: Bool?
	let action: NativeSidebarAction?
	let leadingAction: NativeSidebarAction?
	let accessory: NativeSidebarAction?
	let contextAction: NativeSidebarAction?
}

struct NativeSidebarPresentation: Decodable {
	let source: String
	let available: Bool
	let gestureEnabled: Bool
	let closeLabel: String
	let rows: [NativeSidebarRow]
	let rail: [NativeSidebarRow]
	let colors: [String: String]
}

/// Native controls receive presentation values and opaque action identifiers. All account,
/// folder, permission, and dialog logic remains in the existing application.
@MainActor final class NativeSidebarContentView: UIView {
	var onAction: ((NativeSidebarAction, UIView) -> Void)?
	private let rail = UIView()
	private let scroll = UIScrollView()
	private var rowViews: [SidebarRowView] = []
	private var railViews: [SidebarRowView] = []
	private var rows: [NativeSidebarRow] = []
	private var railRows: [NativeSidebarRow] = []
	private var colors: [String: String] = [:]

	override init(frame: CGRect) {
		super.init(frame: frame)
		addSubview(rail)
		addSubview(scroll)
		scroll.alwaysBounceVertical = true
		scroll.contentInsetAdjustmentBehavior = .never
		NotificationCenter.default.addObserver(self, selector: #selector(updateFonts), name: UIContentSizeCategory.didChangeNotification, object: nil)
	}
	required init?(coder: NSCoder) { fatalError("Not NSCodable") }

	func apply(_ presentation: NativeSidebarPresentation) {
		guard rows != presentation.rows || railRows != presentation.rail || colors != presentation.colors else { return }
		rows = presentation.rows
		railRows = presentation.rail
		colors = presentation.colors
		rebuild()
	}

	@objc private func updateFonts() { rebuild() }

	private func rebuild() {
		rowViews.forEach { $0.removeFromSuperview() }
		railViews.forEach { $0.removeFromSuperview() }
		backgroundColor = sidebarColor(colors["background"])
		rail.backgroundColor = sidebarColor(colors["rail"])
		rowViews = rows.map { makeRow($0, in: scroll, rail: false) }
		railViews = railRows.map { makeRow($0, in: rail, rail: true) }
		setNeedsLayout()
	}

	private func makeRow(_ row: NativeSidebarRow, in parent: UIView, rail: Bool) -> SidebarRowView {
		let result = SidebarRowView(row: row, colors: colors, rail: rail)
		result.onAction = { [weak self] action, sender in self?.onAction?(action, sender) }
		parent.addSubview(result)
		return result
	}

	override func layoutSubviews() {
		super.layoutSubviews()
		rail.frame = CGRect(x: 0, y: 0, width: 44, height: bounds.height)
		scroll.frame = CGRect(x: 44, y: safeAreaInsets.top, width: max(0, bounds.width - 44), height: max(0, bounds.height - safeAreaInsets.top))
		var top: CGFloat = 0
		for row in rowViews {
			row.frame = CGRect(x: 0, y: top, width: scroll.bounds.width, height: row.rowHeight)
			top += row.rowHeight
		}
		scroll.contentSize = CGSize(width: scroll.bounds.width, height: top + max(16, safeAreaInsets.bottom))
		let maximumY = max(0, scroll.contentSize.height - scroll.bounds.height)
		if !scroll.isDragging && !scroll.isDecelerating && scroll.contentOffset.y > maximumY { scroll.contentOffset.y = maximumY }
		var bottom = bounds.height - 16
		for row in railViews.reversed() {
			bottom -= row.rowHeight
			row.frame = CGRect(x: 0, y: bottom, width: 44, height: row.rowHeight)
		}
	}
}

private func sidebarColor(_ value: String?) -> UIColor {
	guard let value else { return .label }
	return UIColor(hex: value) ?? .label
}

@MainActor private final class SidebarRowView: UIView {
	var onAction: ((NativeSidebarAction, UIView) -> Void)?
	private let row: NativeSidebarRow
	private let colors: [String: String]
	private let rail: Bool
	private let background = UIView()
	private let main = UIButton(type: .custom)
	private let leading = UIButton(type: .custom)
	private let accessory = UIButton(type: .custom)
	private let label = UILabel()
	private let subtitle = UILabel()
	private let badge = UILabel()
	private let plus = UIImageView(image: UIImage(named: "SidebarPlus"))
	private let checkbox = UIView()
	private let hierarchyLine = CAShapeLayer()
	private let statusIcon = UIImageView()
	private let textSize: CGFloat
	var rowHeight: CGFloat { max(44, textSize * (row.subtitle == nil ? 1.5 : 2.2) + 8) }

	init(row: NativeSidebarRow, colors: [String: String], rail: Bool) {
		self.row = row
		self.colors = colors
		self.rail = rail
		textSize = UIFontMetrics.default.scaledValue(for: row.kind == "heading" ? 12 : 16)
		super.init(frame: .zero)
		background.layer.cornerRadius = 4
		background.backgroundColor = row.selected == true ? sidebarColor(colors["selected"]) : .clear
		background.isUserInteractionEnabled = false
		addSubview(background)
		addSubview(main)
		layer.addSublayer(hierarchyLine)
		hierarchyLine.strokeColor = sidebarColor(colors["outline"]).cgColor
		hierarchyLine.fillColor = UIColor.clear.cgColor
		hierarchyLine.lineWidth = 1
		hierarchyLine.isHidden = (row.indent ?? 0) == 0
		let foreground = sidebarColor(colors[row.selected == true ? "primary" : "text"])
		label.text = row.label
		label.font = .systemFont(ofSize: textSize, weight: row.kind == "heading" || row.bold == true ? .bold : .regular)
		label.textColor = foreground
		label.lineBreakMode = .byTruncatingTail
		main.addSubview(label)
		label.isHidden = rail
		subtitle.text = row.subtitle
		subtitle.font = .systemFont(ofSize: UIFontMetrics.default.scaledValue(for: 12))
		subtitle.textColor = foreground
		main.addSubview(subtitle)
		main.accessibilityLabel = row.label
		main.accessibilityValue = row.badge.flatMap { $0 > 0 ? String($0) : nil } ?? row.subtitle
		main.accessibilityHint = row.statusLabel
		main.accessibilityIdentifier = "sidebar." + row.id
		main.isEnabled = row.disabled != true
		if row.selected == true { main.accessibilityTraits.insert(.selected) }
		if row.kind == "heading" { main.accessibilityTraits = .header }
		if let checked = row.checked { main.accessibilityTraits = checked ? [.button, .selected] : .button }
		main.addAction(
			UIAction { [weak self] _ in
				guard let self, let action = row.action else { return }
				onAction?(action, main)
			},
			for: .touchUpInside
		)
		leading.tintColor = sidebarColor(row.iconColor ?? colors[row.selected == true ? "primary" : "secondary"])
		if let icon = row.icon { leading.setImage(UIImage(named: "Sidebar" + icon), for: .normal) }
		leading.imageView?.contentMode = .scaleAspectFit
		leading.isUserInteractionEnabled = row.leadingAction != nil || rail
		leading.isAccessibilityElement = row.leadingAction != nil
		leading.accessibilityLabel = row.leadingAction.map { $0.label + ": " + row.label }
		leading.addAction(
			UIAction { [weak self] _ in
				guard let self, let action = row.leadingAction ?? row.action else { return }
				onAction?(action, leading)
			},
			for: .touchUpInside
		)
		addSubview(leading)
		checkbox.layer.cornerRadius = 3
		checkbox.layer.borderWidth = 2
		checkbox.layer.borderColor = sidebarColor(row.iconColor).cgColor
		checkbox.backgroundColor = row.checked == true ? sidebarColor(row.iconColor) : .clear
		checkbox.isHidden = row.checked == nil
		checkbox.isUserInteractionEnabled = false
		main.addSubview(checkbox)
		badge.text = row.badge.map(String.init)
		badge.font = .systemFont(ofSize: 12, weight: .bold)
		badge.textAlignment = .center
		badge.layer.cornerRadius = 8
		badge.clipsToBounds = true
		badge.textColor = sidebarColor(colors[rail ? "onPrimary" : "background"])
		badge.backgroundColor = sidebarColor(colors[rail ? "primary" : "secondary"])
		badge.isHidden = (row.badge ?? 0) <= 0
		badge.isUserInteractionEnabled = false
		addSubview(badge)
		plus.tintColor = leading.tintColor
		plus.isHidden = row.expanded != false
		addSubview(plus)
		statusIcon.image = row.statusIcon.flatMap { UIImage(named: "Sidebar" + $0) }
		statusIcon.tintColor = sidebarColor(colors["secondary"])
		statusIcon.contentMode = .scaleAspectFit
		addSubview(statusIcon)
		if let action = row.accessory {
			accessory.setImage(action.icon.flatMap { UIImage(named: "Sidebar" + $0) }, for: .normal)
			accessory.tintColor = sidebarColor(colors["text"])
			accessory.accessibilityLabel = action.label + ": " + row.label
			accessory.addAction(
				UIAction { [weak self] _ in
					guard let self else { return }
					onAction?(action, accessory)
				},
				for: .touchUpInside
			)
			addSubview(accessory)
		}
		if row.contextAction != nil {
			let press = UILongPressGestureRecognizer(target: self, action: #selector(contextMenu(_:)))
			main.addGestureRecognizer(press)
			main.accessibilityCustomActions = [
				UIAccessibilityCustomAction(name: row.contextAction!.label) { [weak self] _ in
					guard let self, let action = row.contextAction else { return false }
					onAction?(action, main)
					return true
				}
			]
		}
		alpha = row.disabled == true ? 0.5 : 1
	}
	required init?(coder: NSCoder) { fatalError("Not NSCodable") }

	@objc private func contextMenu(_ gesture: UILongPressGestureRecognizer) {
		guard gesture.state == .began, let action = row.contextAction else { return }
		onAction?(action, main)
	}

	override func layoutSubviews() {
		super.layoutSubviews()
		background.frame = bounds.insetBy(dx: 8, dy: 0)
		main.frame = bounds
		let indent = CGFloat(row.indent ?? 0) * 12
		leading.frame = CGRect(x: rail ? 0 : 8 + indent, y: (bounds.height - 44) / 2, width: rail ? 44 : 40, height: 44)
		leading.imageView?.bounds.size = CGSize(width: 24, height: 24)
		let hasLeading = row.icon != nil || row.checked != nil
		let labelX: CGFloat = (row.checked != nil ? 42 : hasLeading ? 56 : 16) + indent
		let reserve: CGFloat =
			(row.accessory != nil ? 44 : badge.isHidden ? 16 : max(16, badge.intrinsicContentSize.width + 8) + 16) + (row.statusIcon == nil ? 0 : 28)
		let labelHeight = textSize * 1.3
		label.frame = CGRect(
			x: labelX,
			y: row.subtitle == nil ? (bounds.height - labelHeight) / 2 + (row.kind == "heading" ? 4 : 0) : 4,
			width: max(0, bounds.width - labelX - reserve),
			height: labelHeight
		)
		subtitle.frame = CGRect(x: labelX, y: label.frame.maxY, width: label.bounds.width, height: textSize * 1.1)
		checkbox.frame = CGRect(x: 12, y: (bounds.height - 18) / 2, width: 18, height: 18)
		accessory.frame = CGRect(x: bounds.width - 44, y: 0, width: 44, height: bounds.height)
		statusIcon.frame = CGRect(x: bounds.width - (row.accessory == nil ? 16 : 44) - 28, y: bounds.midY - 12, width: 24, height: 24)
		let badgeWidth = max(16, badge.intrinsicContentSize.width + 8)
		badge.frame = CGRect(x: bounds.width - badgeWidth - (rail ? 3 : 16), y: rail ? 2 : (bounds.height - 16) / 2, width: badgeWidth, height: 16)
		plus.frame = CGRect(x: leading.frame.maxX - 13, y: leading.frame.maxY - 17, width: 12, height: 12)
		let connector = UIBezierPath()
		let left = 8 + indent
		let middle = bounds.midY + 1
		if row.lastSibling == true || row.selectedPath == true {
			connector.move(to: CGPoint(x: left, y: -10 - CGFloat(row.previousRows ?? 0) * rowHeight))
			connector.addLine(to: CGPoint(x: left, y: middle - 3))
			connector.addQuadCurve(to: CGPoint(x: left + 3, y: middle), controlPoint: CGPoint(x: left, y: middle))
		} else {
			connector.move(to: CGPoint(x: left, y: middle))
		}
		connector.addLine(to: CGPoint(x: left + 10, y: middle))
		hierarchyLine.path = connector.cgPath
	}
}

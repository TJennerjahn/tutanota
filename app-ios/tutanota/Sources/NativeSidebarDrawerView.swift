// Drawer motion adapted from Increader NativeSidebarDrawerView.
// Keep its geometry, spring, interruption behavior, and gesture projection in sync.
import UIKit

@MainActor final class NativeSidebarDrawerView: UIView {
	enum Edge {
		case leading
		case trailing

		fileprivate var openingDirection: CGFloat {
			switch self {
			case .leading: 1
			case .trailing: -1
			}
		}
	}

	struct Configuration {
		let edge: Edge
		let maximumWidth: CGFloat
		let minimumForegroundWidth: CGFloat
		let activationWidth: CGFloat

		static let application = Configuration(edge: .leading, maximumWidth: 304, minimumForegroundWidth: 64, activationWidth: 56)

		static let reader = Configuration(edge: .trailing, maximumWidth: 360, minimumForegroundWidth: 56, activationWidth: 28)
	}

	var onSettled: (() -> Void)?
	private let configuration: Configuration
	private let contentView: UIView
	private let onOffsetChange: () -> Void
	private var contentWidthConstraint: NSLayoutConstraint!
	private var panStart: CGFloat = 0
	private var targetOpen = false
	private(set) var isTracking = false
	private var animator: UIViewPropertyAnimator?
	private var layoutWidth: CGFloat = 0
	private(set) var offset: CGFloat = 0
	private(set) var available = false

	init(contentView: UIView, configuration: Configuration, onOffsetChange: @escaping () -> Void) {
		self.contentView = contentView
		self.configuration = configuration
		self.onOffsetChange = onOffsetChange
		super.init(frame: .zero)
		translatesAutoresizingMaskIntoConstraints = false
		clipsToBounds = true
		isHidden = true
		configureLayout()
		applyRevealProgress(0)
	}

	@available(*, unavailable) required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

	var isRevealed: Bool { offset > 0.01 }

	var foregroundTranslation: CGFloat { configuration.edge.openingDirection * offset }

	func maximumOffset(viewWidth: CGFloat) -> CGFloat { min(configuration.maximumWidth, max(0, viewWidth - configuration.minimumForegroundWidth)) }

	func progress(viewWidth: CGFloat) -> CGFloat { offset / max(maximumOffset(viewWidth: viewWidth), 1) }

	func isOpen(viewWidth: CGFloat) -> Bool { offset > maximumOffset(viewWidth: viewWidth) * 0.5 }

	func setAvailable(_ available: Bool) {
		self.available = available
		if available { isHidden = false } else if !isRevealed { isHidden = true }
	}

	func updateLayout(viewWidth: CGFloat) {
		let maximumOffset = maximumOffset(viewWidth: viewWidth)
		contentWidthConstraint.constant = maximumOffset
		setOffset(targetOpen && !isTracking ? maximumOffset : min(offset, maximumOffset), viewWidth: viewWidth)
	}

	func gestureShouldBegin(startX: CGFloat, velocity: CGPoint, viewWidth: CGFloat, interactionEnabled: Bool) -> Bool {
		guard available, interactionEnabled, abs(velocity.x) > abs(velocity.y) else { return false }

		let openingVelocity = configuration.edge.openingDirection * velocity.x
		if offset > 0 { return openingVelocity < 0 || offset < maximumOffset(viewWidth: viewWidth) }
		let startsAtEdge: Bool
		switch configuration.edge {
		case .leading: startsAtEdge = startX <= configuration.activationWidth
		case .trailing: startsAtEdge = startX >= viewWidth - configuration.activationWidth
		}
		return startsAtEdge && openingVelocity > 0
	}

	func beginTracking() {
		isTracking = true
		stopAtVisibleOffset()
		panStart = offset
	}

	@discardableResult func track(translationX: CGFloat, viewWidth: CGFloat) -> CGFloat {
		let trackedOffset = panStart + configuration.edge.openingDirection * translationX
		setOffset(trackedOffset, viewWidth: viewWidth)
		return offset
	}

	func shouldOpen(velocityX: CGFloat, viewWidth: CGFloat, cancelled: Bool = false) -> Bool {
		if cancelled { return targetOpen }
		let projectedOffset = offset + configuration.edge.openingDirection * velocityX * 0.18
		return projectedOffset >= maximumOffset(viewWidth: viewWidth) * 0.5
	}

	func setOpen(_ open: Bool, initialVelocity: CGFloat = 0, viewWidth: CGFloat) {
		guard available || !open else { return }
		// Web presentation updates can arrive during a native transition. A
		// matching projection must not cancel the transition already in flight.
		if animator != nil, targetOpen == open, !isTracking { return }
		stopAtVisibleOffset()
		isTracking = false
		targetOpen = open
		if open { isHidden = false }

		let destination = open ? maximumOffset(viewWidth: viewWidth) : 0
		let remaining = abs(destination - offset)
		guard remaining > 0.01, !UIAccessibility.isReduceMotionEnabled else {
			setOffset(destination, viewWidth: viewWidth)
			updateVisibilityAfterMotion()
			return
		}

		let duration = min(0.34, max(0.16, TimeInterval(remaining / max(abs(initialVelocity), 900))))
		let timing = UISpringTimingParameters(dampingRatio: 0.92)
		let nextAnimator = UIViewPropertyAnimator(duration: duration, timingParameters: timing)
		nextAnimator.addAnimations { [weak self] in self?.setOffset(destination, viewWidth: viewWidth) }
		nextAnimator.addCompletion { [weak self] _ in
			guard let self else { return }
			animator = nil
			setOffset(destination, viewWidth: viewWidth)
			updateVisibilityAfterMotion()
		}
		animator = nextAnimator
		nextAnimator.startAnimation()
	}

	private func stopAtVisibleOffset() {
		guard let animator else { return }
		// Model values already contain the animation destination. Start a new
		// gesture or reversed transition at the currently displayed position.
		let visibleProgress = contentView.layer.presentation().map { min(1, max(0, ($0.affineTransform().a - 0.975) / 0.025)) }
		animator.stopAnimation(true)
		self.animator = nil
		if let visibleProgress { UIView.performWithoutAnimation { setOffset(visibleProgress * maximumOffset(viewWidth: layoutWidth), viewWidth: layoutWidth) } }
	}

	private func configureLayout() {
		contentView.translatesAutoresizingMaskIntoConstraints = false
		addSubview(contentView)
		contentWidthConstraint = contentView.widthAnchor.constraint(equalToConstant: configuration.maximumWidth)
		var constraints = [
			contentView.topAnchor.constraint(equalTo: topAnchor), contentView.bottomAnchor.constraint(equalTo: bottomAnchor), contentWidthConstraint!,
		]
		switch configuration.edge {
		case .leading: constraints.append(contentView.leadingAnchor.constraint(equalTo: leadingAnchor))
		case .trailing: constraints.append(contentView.trailingAnchor.constraint(equalTo: trailingAnchor))
		}
		NSLayoutConstraint.activate(constraints)
	}

	private func setOffset(_ value: CGFloat, viewWidth: CGFloat) {
		layoutWidth = viewWidth
		offset = min(maximumOffset(viewWidth: viewWidth), max(0, value))
		let revealProgress = progress(viewWidth: viewWidth)
		applyRevealProgress(revealProgress)
		let interactive = revealProgress > 0.01
		isUserInteractionEnabled = interactive
		accessibilityElementsHidden = !interactive
		onOffsetChange()
	}

	private func applyRevealProgress(_ progress: CGFloat) {
		let clamped = min(1, max(0, progress))
		contentView.transform = CGAffineTransform(translationX: configuration.edge.openingDirection * (1 - clamped) * 4, y: 0)
			.scaledBy(x: 0.975 + clamped * 0.025, y: 0.975 + clamped * 0.025)
		contentView.alpha = 0.94 + clamped * 0.06
	}

	private func updateVisibilityAfterMotion() {
		let completion = onSettled
		onSettled = nil
		completion?()
		if !available && !isRevealed { isHidden = true }
	}
}

import TutanotaSharedFramework
import UIKit
import WebKit

/// The live UIKit sidebar and live web app are siblings. No snapshots or second web session.
@MainActor final class NativeSidebarController: UIViewController, WKScriptMessageHandler, UIGestureRecognizerDelegate {
	private let content: UIViewController
	private let webView: WKWebView
	private let sidebarContent = NativeSidebarContentView()
	private lazy var drawer = NativeSidebarDrawerView(contentView: sidebarContent, configuration: .application) { [weak self] in self?.applyMotion() }
	private let foreground = UIView()
	private let surface = UIView()
	private let veil = UIView()
	private let dismissControl = UIButton(type: .custom)
	private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
	private var presentation: NativeSidebarPresentation?
	private var keyboardVisible = false
	private var actionPending = false
	private var layoutSize: CGSize = .zero

	init(content: UIViewController, webView: WKWebView) {
		self.content = content
		self.webView = webView
		super.init(nibName: nil, bundle: nil)
		webView.configuration.userContentController.add(WeakSidebarMessageHandler(self), name: "tutaSidebar")
		webView.configuration.userContentController.addUserScript(
			WKUserScript(
				source: "window.tutaNativeSidebar = { update: state => window.webkit.messageHandlers.tutaSidebar.postMessage(state) };",
				injectionTime: .atDocumentStart,
				forMainFrameOnly: true
			)
		)
	}
	required init?(coder: NSCoder) { fatalError("Not NSCodable") }
	override var childForStatusBarStyle: UIViewController? { content }

	override func viewDidLoad() {
		super.viewDidLoad()
		view.addSubview(drawer)
		pin(drawer, to: view)
		view.addSubview(foreground)
		pin(foreground, to: view)
		foreground.addSubview(surface)
		pin(surface, to: foreground)
		surface.clipsToBounds = true
		surface.layer.cornerCurve = .continuous
		foreground.layer.shadowColor = UIColor.black.cgColor
		foreground.layer.shadowRadius = 14
		foreground.layer.shadowOffset = CGSize(width: -5, height: 0)
		addChild(content)
		surface.addSubview(content.view)
		pin(content.view, to: surface)
		content.didMove(toParent: self)
		veil.backgroundColor = .white
		veil.isUserInteractionEnabled = false
		surface.addSubview(veil)
		pin(veil, to: surface)
		surface.addSubview(dismissControl)
		pin(dismissControl, to: surface)
		dismissControl.addAction(UIAction { [weak self] _ in self?.setOpen(false) }, for: .touchUpInside)
		pan.maximumNumberOfTouches = 1
		pan.delegate = self
		foreground.addGestureRecognizer(pan)
		sidebarContent.onAction = { [weak self] action, sender in self?.perform(action, sender: sender) }
		applyMotion()
	}

	private func pin(_ child: UIView, to parent: UIView) {
		child.translatesAutoresizingMaskIntoConstraints = false
		NSLayoutConstraint.activate([
			child.leadingAnchor.constraint(equalTo: parent.leadingAnchor), child.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
			child.topAnchor.constraint(equalTo: parent.topAnchor), child.bottomAnchor.constraint(equalTo: parent.bottomAnchor),
		])
	}

	override func viewDidLayoutSubviews() {
		super.viewDidLayoutSubviews()
		if layoutSize != view.bounds.size {
			layoutSize = view.bounds.size
			drawer.updateLayout(viewWidth: view.bounds.width)
		}
		foreground.layer.shadowPath = UIBezierPath(roundedRect: foreground.bounds, cornerRadius: 26).cgPath
	}

	func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
		guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "asset", message.frameInfo.request.url?.host == "app",
			let body = message.body as? [String: Any], let type = body["type"] as? String
		else { return }
		loadViewIfNeeded()
		switch type {
		case "presentation":
			guard let data = try? JSONSerialization.data(withJSONObject: body), let next = try? JSONDecoder().decode(NativeSidebarPresentation.self, from: data)
			else { return }
			if presentation?.source != next.source { setOpen(false) }
			presentation = next
			sidebarContent.apply(next)
			view.backgroundColor = next.colors["background"].flatMap(UIColor.init(hex:))
			let light = view.backgroundColor?.isLight() ?? true
			overrideUserInterfaceStyle = light ? .light : .dark
			dismissControl.accessibilityLabel = next.closeLabel
			drawer.setAvailable(next.available)
			if !next.available { setOpen(false) }
			pan.isEnabled = next.available && (next.gestureEnabled || drawer.isRevealed) && !actionPending
		case "open":
			guard body["source"] as? String == presentation?.source, presentation?.available == true, !actionPending else { return }
			view.endEditing(true)
			setOpen(true)
		case "reset": reset()
		default: break
		}
	}

	func reset() {
		presentation = nil
		actionPending = false
		guard isViewLoaded else { return }
		drawer.setAvailable(false)
		setOpen(false)
	}

	func setKeyboardVisible(_ visible: Bool) {
		keyboardVisible = visible
		if visible && isViewLoaded { setOpen(false) }
	}

	private func setOpen(_ open: Bool, velocity: CGFloat = 0) { drawer.setOpen(open, initialVelocity: velocity, viewWidth: view.bounds.width) }

	private func applyMotion() {
		let progress = drawer.progress(viewWidth: view.bounds.width)
		foreground.transform = CGAffineTransform(translationX: drawer.foregroundTranslation, y: 0)
		surface.layer.cornerRadius = progress * 26
		foreground.layer.shadowOpacity = Float(progress * 0.18)
		veil.alpha = progress * (traitCollection.userInterfaceStyle == .dark ? 0.09 : 0.14)
		let blocksForeground = progress > 0.01
		dismissControl.isHidden = !blocksForeground
		content.view.isUserInteractionEnabled = !blocksForeground
		content.view.accessibilityElementsHidden = blocksForeground
		pan.isEnabled = presentation?.available == true && (presentation?.gestureEnabled == true || blocksForeground) && !actionPending
	}

	func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
		let location = pan.location(in: view)
		let translation = pan.translation(in: view)
		return drawer.gestureShouldBegin(
			startX: location.x - translation.x,
			velocity: pan.velocity(in: view),
			viewWidth: view.bounds.width,
			interactionEnabled: !actionPending && !keyboardVisible && (presentation?.gestureEnabled == true || drawer.isRevealed)
		)
	}

	@objc private func handlePan(_ gesture: UIPanGestureRecognizer) {
		switch gesture.state {
		case .began:
			view.endEditing(true)
			drawer.beginTracking()
		case .changed: drawer.track(translationX: gesture.translation(in: view).x, viewWidth: view.bounds.width)
		case .ended, .cancelled:
			let velocity = gesture.velocity(in: view).x
			setOpen(drawer.shouldOpen(velocityX: velocity, viewWidth: view.bounds.width, cancelled: gesture.state == .cancelled), velocity: velocity)
		default: break
		}
	}

	override func accessibilityPerformEscape() -> Bool {
		guard drawer.isRevealed else { return false }
		setOpen(false)
		return true
	}

	private func perform(_ action: NativeSidebarAction, sender: UIView) {
		guard let presentation, presentation.available, drawer.isRevealed, !actionPending else { return }
		let source = presentation.source
		let rect = sender.convert(sender.bounds, to: view)
		let dispatch = { [weak self] in
			guard let self, self.presentation?.source == source else { return }
			let payload: [String: Any] = ["source": source, "id": action.id, "rect": [rect.minX, rect.minY, rect.width, rect.height]]
			guard let data = try? JSONSerialization.data(withJSONObject: payload), let json = String(data: data, encoding: .utf8) else { return }
			webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tuta-native-sidebar-action', {detail: \(json)}))", completionHandler: nil)
		}
		if action.close {
			// Complete native closure before a web dialog takes focus. Use the animator's
			// actual completion, including Reduce Motion, rather than a guessed timeout.
			actionPending = true
			drawer.onSettled = { [weak self] in
				guard let self else { return }
				actionPending = false
				applyMotion()
				dispatch()
			}
			setOpen(false)
		} else {
			dispatch()
		}
	}
}

@MainActor private final class WeakSidebarMessageHandler: NSObject, WKScriptMessageHandler {
	private weak var handler: (any WKScriptMessageHandler)?
	init(_ handler: any WKScriptMessageHandler) { self.handler = handler }
	func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
		handler?.userContentController(userContentController, didReceive: message)
	}
}

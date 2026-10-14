import TutanotaSharedFramework
import UIKit
import WebKit

@MainActor protocol NativeTabBarHosting: AnyObject {
	func reset()
	func setKeyboardVisible(_ visible: Bool)
	func applyTheme(_ theme: [String: String])
}

/// UIKit owns the bar; the existing single web app continues to own every route and screen.
@available(iOS 26.0, *) final class NativeTabBarController: UIViewController, UITabBarControllerDelegate, NativeTabBarHosting, WKScriptMessageHandler {
	private struct Tab: Decodable, Equatable {
		let id: String
		let title: String
	}

	private struct State: Decodable {
		let visible: Bool
		let tabs: [Tab]
		let selected: String?
	}

	private let content: UIViewController
	private let webView: WKWebView
	private let chrome = UITabBarController()
	private let overlay = TabBarOverlayView()
	private var pendingSelection: String?
	private var applyingWebState = false
	private var nativeTabs: [String: UITab] = [:]
	private var descriptors: [Tab] = []
	private var requestedVisible = false
	private var keyboardVisible = false
	private var lastInset: Int?
	private static let symbols = [
		"mail": "envelope.fill", "contacts": "person.2.fill", "calendar": "calendar", "drive": "externaldrive.fill", "search": "magnifyingglass",
	]

	init(content: UIViewController, webView: WKWebView) {
		self.content = content
		self.webView = webView
		super.init(nibName: nil, bundle: nil)
		chrome.delegate = self
		chrome.mode = .tabBar
		// The scrollable panels live inside the web app, not in UIKit's scroll view.
		chrome.tabBarMinimizeBehavior = .never
		webView.configuration.userContentController.add(WeakTabBarMessageHandler(self), name: "tutaTabBar")
		webView.configuration.userContentController.addUserScript(
			WKUserScript(
				source: "window.tutaNativeTabBar = { update: state => window.webkit.messageHandlers.tutaTabBar.postMessage(state) };",
				injectionTime: .atDocumentStart,
				forMainFrameOnly: true
			)
		)
	}

	required init?(coder: NSCoder) { fatalError("Not NSCodable") }

	override func viewDidLoad() {
		super.viewDidLoad()
		// The web app is a permanent, full-screen sibling of UIKit's navigation chrome.
		// Switching native tabs must never reparent or transition the shared WKWebView.
		addChild(content)
		view.addSubview(content.view)
		pin(content.view, to: view)
		content.didMove(toParent: self)

		view.addSubview(overlay)
		pin(overlay, to: view)
		addChild(chrome)
		overlay.addSubview(chrome.view)
		pin(chrome.view, to: overlay)
		chrome.view.backgroundColor = .clear
		chrome.didMove(toParent: self)
		overlay.tabBar = chrome.tabBar
		chrome.setTabs([makeTab(Tab(id: "mail", title: ""))], animated: false)
		updateVisibility()
	}

	private func pin(_ child: UIView, to parent: UIView) {
		child.translatesAutoresizingMaskIntoConstraints = false
		NSLayoutConstraint.activate([
			child.leadingAnchor.constraint(equalTo: parent.leadingAnchor), child.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
			child.topAnchor.constraint(equalTo: parent.topAnchor), child.bottomAnchor.constraint(equalTo: parent.bottomAnchor),
		])
	}

	override var childForStatusBarStyle: UIViewController? { content }

	private func makeTab(_ descriptor: Tab) -> UITab {
		if let existing = nativeTabs[descriptor.id] {
			existing.title = descriptor.title
			return existing
		}
		let container = UIViewController()
		container.view.backgroundColor = .clear
		let tab: UITab
		if descriptor.id == "search" {
			let search = UISearchTab { _ in container }
			// Search remains the web app's contextual search, including its field and focus handling.
			search.automaticallyActivatesSearch = false
			tab = search
		} else {
			tab = UITab(title: descriptor.title, image: UIImage(systemName: Self.symbols[descriptor.id]!), identifier: descriptor.id) { _ in container }
		}
		tab.title = descriptor.title
		tab.userInfo = descriptor.id
		nativeTabs[descriptor.id] = tab
		return tab
	}

	func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
		// Only our bundled top-level document may drive native navigation chrome.
		guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "asset", message.frameInfo.request.url?.host == "app",
			let data = try? JSONSerialization.data(withJSONObject: message.body), let state = try? JSONDecoder().decode(State.self, from: data),
			state.tabs.count <= Self.symbols.count, Set(state.tabs.map(\.id)).count == state.tabs.count, state.tabs.allSatisfy({ Self.symbols[$0.id] != nil })
		else { return }

		requestedVisible = state.visible && !state.tabs.isEmpty

		UIView.performWithoutAnimation {
			applyingWebState = true
			defer { applyingWebState = false }
			if !state.tabs.isEmpty && state.tabs != descriptors {
				descriptors = state.tabs
				chrome.setTabs(state.tabs.map(makeTab), animated: false)
				if #available(iOS 27.0, *) { chrome.prominentTabIdentifier = chrome.tabs.first(where: { $0.userInfo as? String == "search" })?.identifier }
			}
			if state.tabs.isEmpty || !state.visible || state.selected == pendingSelection || !state.tabs.contains(where: { $0.id == pendingSelection }) {
				pendingSelection = nil
			}
			// A delayed web render must not undo a newer native tap. Matching acknowledgements
			// need no setter call: UIKit has already selected and animated that tab.
			if pendingSelection == nil, let selected = chrome.tabs.first(where: { $0.userInfo as? String == state.selected }), chrome.selectedTab !== selected {
				chrome.selectedTab = selected
			}
			updateVisibility()
		}
	}

	func tabBarController(_ tabBarController: UITabBarController, shouldSelectTab tab: UITab) -> Bool { requestedVisible && !keyboardVisible }

	func tabBarController(_ tabBarController: UITabBarController, didSelectTab tab: UITab, previousTab: UITab?) {
		guard requestedVisible, !applyingWebState, let id = tab.userInfo as? String, let encoded = try? JSONEncoder().encode(id),
			let json = String(data: encoded, encoding: .utf8)
		else { return }
		pendingSelection = tab === previousTab ? nil : id
		webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tuta-native-tab-select', {detail: \(json)}))", completionHandler: nil)
	}

	func reset() {
		requestedVisible = false
		pendingSelection = nil
		lastInset = nil
		if isViewLoaded { updateVisibility() }
	}

	func setKeyboardVisible(_ visible: Bool) {
		keyboardVisible = visible
		updateVisibility()
	}

	private func updateVisibility() {
		let hidden = !requestedVisible || keyboardVisible
		if chrome.isTabBarHidden != hidden { chrome.setTabBarHidden(hidden, animated: false) }
		overlay.isHidden = hidden
		view.setNeedsLayout()
	}

	override func viewDidLayoutSubviews() {
		super.viewDidLayoutSubviews()
		guard !overlay.isHidden else { return }
		// Only scroll-content insets reserve this space; the web surface itself extends underneath the glass.
		let barFrame = chrome.tabBar.convert(chrome.tabBar.bounds, to: view)
		let inset = Int(ceil(max(0, view.bounds.maxY - barFrame.minY)))
		guard inset > 0, inset != lastInset else { return }
		lastInset = inset
		webView.evaluateJavaScript("document.documentElement.style.setProperty('--native-tab-bar-height', '\(inset)px')", completionHandler: nil)
	}

	func applyTheme(_ theme: [String: String]) {
		guard let background = theme["surface"].flatMap(UIColor.init(hex:)) else { return }
		view.backgroundColor = background
		overrideUserInterfaceStyle = background.isLight() ? .light : .dark
		chrome.tabBar.tintColor = theme["primary"].flatMap(UIColor.init(hex:))
	}
}

/// Only UIKit's bar handles touches in this overlay. The full-screen web sibling handles
/// everything else, including scrolling through the transparent area behind the bar.
@MainActor private final class TabBarOverlayView: UIView {
	weak var tabBar: UITabBar?

	override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
		guard !isHidden, let tabBar, !tabBar.isHidden else { return nil }
		return tabBar.hitTest(tabBar.convert(point, from: self), with: event)
	}
}

/// WKUserContentController retains its handlers; do not let it retain the entire controller tree.
@MainActor private final class WeakTabBarMessageHandler: NSObject, WKScriptMessageHandler {
	private weak var handler: (any WKScriptMessageHandler)?
	init(_ handler: any WKScriptMessageHandler) { self.handler = handler }
	func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
		handler?.userContentController(userContentController, didReceive: message)
	}
}

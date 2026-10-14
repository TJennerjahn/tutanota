import UIKit

/// The mail app has one scene; process-wide services remain owned by AppDelegate.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
	var window: UIWindow?

	private var appDelegate: AppDelegate { UIApplication.shared.delegate as! AppDelegate }

	func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
		guard let windowScene = scene as? UIWindowScene else { return }
		window = appDelegate.connectWindow(to: windowScene)
		openURLs(connectionOptions.urlContexts)
	}

	func sceneDidBecomeActive(_ scene: UIScene) { appDelegate.applicationDidBecomeActive(UIApplication.shared) }

	func sceneDidEnterBackground(_ scene: UIScene) { appDelegate.applicationDidEnterBackground(UIApplication.shared) }

	func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) { openURLs(URLContexts) }

	private func openURLs(_ contexts: Set<UIOpenURLContext>) {
		for context in contexts {
			var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
			options[.sourceApplication] = context.options.sourceApplication
			options[.annotation] = context.options.annotation
			_ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
		}
	}
}

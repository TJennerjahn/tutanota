/** The iOS mail shell advertises this capability only when it hosts a native tab bar. */
export type NativeTab = { id: string; title: string }
export type NativeTabBarState = { visible: boolean; tabs: NativeTab[]; selected: string | null }
export type NativeTabBarBridge = { update(state: NativeTabBarState): void }

// Route resolution can unmount the old view one frame before mounting its replacement.
// Wait through that render boundary before publishing a disappearance, but reject taps immediately.
function afterRouteRender(callback: () => void) {
	requestAnimationFrame(() => requestAnimationFrame(callback))
}

declare global {
	interface Window {
		tutaNativeTabBar?: NativeTabBarBridge
	}
}

/** Owns the handoff between successive BottomNav instances during web route changes. */
export class NativeTabBarCoordinator {
	private owner: object | null = null
	private state: NativeTabBarState = { visible: false, tabs: [], selected: null }
	private lastSent: string | null = null
	private select: ((id: string) => void) | null = null
	private handoffTabs: NativeTab[] = []
	private queuedSelection: string | null = null

	constructor(
		private readonly bridge: NativeTabBarBridge,
		private readonly afterRender: (callback: () => void) => void = afterRouteRender,
	) {}

	update(owner: object, state: NativeTabBarState, select: (id: string) => void) {
		this.owner = owner
		this.state = state
		this.select = select
		this.publish()
		this.handoffTabs = []
		const queued = this.queuedSelection
		this.queuedSelection = null
		if (queued !== null) this.selectTab(queued)
	}

	remove(owner: object) {
		// An old route can unmount after the new route has already mounted its bar.
		if (owner !== this.owner) return
		this.owner = null
		this.select = null
		this.handoffTabs = this.state.visible ? this.state.tabs : []
		this.state = { visible: false, tabs: [], selected: null }
		const removedState = this.state
		this.afterRender(() => {
			if (this.state === removedState) {
				this.handoffTabs = []
				this.queuedSelection = null
				this.publish()
			}
		})
	}

	selectTab(id: string) {
		// UIKit stays interactive while the web route hands over to its replacement.
		// Retain the latest tap until that route installs its callback; never call a removed owner.
		if (this.owner === null && this.handoffTabs.some((tab) => tab.id === id)) {
			this.queuedSelection = id
			return
		}
		if (this.state.visible && this.state.tabs.some((tab) => tab.id === id)) this.select?.(id)
	}

	private publish() {
		const encoded = JSON.stringify(this.state)
		if (encoded === this.lastSent) return
		this.bridge.update(this.state)
		this.lastSent = encoded
	}
}

let coordinator: NativeTabBarCoordinator | null = null

export function getNativeTabBar(): NativeTabBarCoordinator | null {
	if (!window.tutaNativeTabBar) return null
	if (!coordinator) {
		coordinator = new NativeTabBarCoordinator(window.tutaNativeTabBar)
		window.addEventListener("tuta-native-tab-select", (event) => {
			const id: unknown = (event as CustomEvent).detail
			if (typeof id === "string") coordinator?.selectTab(id)
		})
	}
	return coordinator
}

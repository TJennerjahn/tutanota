import o from "@tutao/otest"
import { NativeTabBarCoordinator, NativeTabBarState } from "../../../src/applications/mail-app/gui/NativeTabBar"

o.spec("NativeTabBar", () => {
	const shown: NativeTabBarState = {
		visible: true,
		tabs: [
			{ id: "mail", title: "Mail" },
			{ id: "search", title: "Search" },
		],
		selected: "mail",
	}
	let messages: NativeTabBarState[]
	let selections: string[]
	let bar: NativeTabBarCoordinator
	let afterRender: Array<() => void>
	const first = {}
	const second = {}

	o.beforeEach(() => {
		messages = []
		selections = []
		afterRender = []
		bar = new NativeTabBarCoordinator({ update: (state) => messages.push(state) }, (callback) => afterRender.push(callback))
	})

	o("removing the previous route cannot hide the new route's bar", () => {
		bar.update(first, shown, () => selections.push("old"))
		bar.update(second, { ...shown, selected: "search" }, (id) => selections.push(id))
		bar.remove(first)
		bar.selectTab("search")
		o(messages.length).equals(2)
		o(messages[1].visible).equals(true)
		o(selections).deepEquals(["search"])
	})

	o("a route handoff does not hide the bar between the old unmount and new mount", () => {
		bar.update(first, shown, () => {})
		bar.remove(first)
		bar.update(second, { ...shown, selected: "search" }, () => {})
		for (const callback of afterRender) callback()
		o(messages.map((state) => state.visible)).deepEquals([true, true])
	})

	o("the latest tap during a route handoff reaches the replacement route", () => {
		bar.update(first, shown, () => {})
		bar.remove(first)
		bar.selectTab("search")
		bar.selectTab("mail")
		bar.update(second, { ...shown, selected: "search" }, (id) => selections.push(id))
		for (const callback of afterRender) callback()
		o(selections).deepEquals(["mail"])
	})

	o("unmounting for a detail or action toolbar hides the native bar and rejects late taps", () => {
		bar.update(first, shown, (id) => selections.push(id))
		bar.remove(first)
		bar.selectTab("mail")
		for (const callback of afterRender) callback()
		o(messages[1]).deepEquals({ visible: false, tabs: [], selected: null })
		o(selections).deepEquals([])
		// A later return from the detail must not replay the tap made on the disappearing bar.
		bar.update(second, shown, (id) => selections.push(id))
		o(selections).deepEquals([])
	})

	o("a modal hides the bar without losing available tabs or the selected route", () => {
		bar.update(first, { ...shown, visible: false }, (id) => selections.push(id))
		bar.selectTab("search")
		o(selections).deepEquals([])
		bar.update(first, shown, (id) => selections.push(id))
		bar.selectTab("search")
		o(selections).deepEquals(["search"])
	})

	o("ignores tabs disabled by account capabilities", () => {
		bar.update(first, shown, (id) => selections.push(id))
		bar.selectTab("contacts")
		o(selections).deepEquals([])
	})

	o("identical redraws do not resend state but do update the navigation callback", () => {
		bar.update(first, shown, () => selections.push("old"))
		bar.update(second, shown, () => selections.push("new context"))
		bar.selectTab("search")
		o(messages.length).equals(1)
		o(selections).deepEquals(["new context"])
	})
})

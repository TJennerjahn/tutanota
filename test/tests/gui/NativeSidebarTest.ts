import o from "@tutao/otest"
import { collectNativeSidebar, nativeSidebarItem, NativeSidebarActions, SidebarItem } from "../../../src/ui/nav/NativeSidebar"

o.spec("NativeSidebar", () => {
	o.spec("presentation", () => {
		let root: HTMLElement
		let previousBridge: Window["tutaNativeSidebar"]
		o.beforeEach(() => {
			previousBridge = window.tutaNativeSidebar
			window.tutaNativeSidebar = { update: () => {} }
			root = document.createElement("div")
		})
		o.afterEach(() => {
			window.tutaNativeSidebar = previousBridge
		})
		function row(parent: HTMLElement, item: SidebarItem) {
			const dom = document.createElement("div")
			parent.append(dom)
			nativeSidebarItem(item).oncreate?.({ dom })
			return dom
		}
		const action = { label: "Open", close: true, run: () => {} }

		o("a compound folder emits one row and its original action, not its nested buttons", () => {
			const parent = row(root, { label: "Inbox", icon: "Inbox", badge: 3, selected: true, action })
			row(parent, { label: "Nested button", action })
			const rail = document.createElement("drawer-menu")
			root.append(rail)
			row(rail, { label: "Settings", action })
			const result = collectNativeSidebar(root)
			o(result.rows.map((item) => item.label)).deepEquals(["Inbox"])
			o(result.rows[0].badge).equals(3)
			o(result.rows[0].selected).equals(true)
			o(result.rail.map((item) => item.label)).deepEquals(["Settings"])
			o(result.actions.size).equals(2)
			o(result.actions.get(result.rows[0].action!.id)).equals(action.run)
		})
		o("collapsed groups and disabled controls cannot expose invocable native actions", () => {
			const expander = document.createElement("div")
			expander.className = "expander-panel"
			const content = document.createElement("div")
			content.style.opacity = "0"
			expander.append(content)
			root.append(expander)
			row(content, { label: "Hidden child", action })
			row(root, { label: "Disabled", disabled: true, action, accessory: action, contextAction: action })
			const collapsed = collectNativeSidebar(root)
			o(collapsed.rows.map((item) => item.label)).deepEquals(["Disabled"])
			o(collapsed.actions.size).equals(0)
			content.style.opacity = "1"
			o(collectNativeSidebar(root).rows.map((item) => item.label)).deepEquals(["Hidden child", "Disabled"])
		})
		o("a redraw updates the label and callback while keeping the native row identity", () => {
			const dom = row(root, { label: "Before", action })
			const before = collectNativeSidebar(root).rows[0]
			const next = { ...action, run: () => {} }
			nativeSidebarItem({ label: "After", action: next }).onupdate?.({ dom })
			const after = collectNativeSidebar(root)
			o(after.rows[0].id).equals(before.id)
			o(after.rows[0].label).equals("After")
			o(after.actions.get(before.action!.id)).equals(next.run)
		})
	})
	o("a stale native row cannot invoke an action after a route or account change", () => {
		const actions = new NativeSidebarActions()
		const calls: string[] = []
		actions.replace("mail", new Map([["row", () => calls.push("old")]]))
		actions.replace("contacts", new Map([["row", () => calls.push("current")]]))
		o(actions.run("mail", "row", {} as MouseEvent, {} as HTMLElement)).equals(false)
		o(actions.run("contacts", "unknown", {} as MouseEvent, {} as HTMLElement)).equals(false)
		o(actions.run("contacts", "row", {} as MouseEvent, {} as HTMLElement)).equals(true)
		o(calls).deepEquals(["current"])
	})
	o("refreshing a presentation replaces callbacks even when row identifiers are unchanged", () => {
		const actions = new NativeSidebarActions()
		const calls: string[] = []
		actions.replace("mail", new Map([["folder", () => calls.push("old")]]))
		actions.replace("mail", new Map([["folder", () => calls.push("new")]]))
		actions.run("mail", "folder", {} as MouseEvent, {} as HTMLElement)
		o(calls).deepEquals(["new"])
		actions.replace(null, new Map())
		o(actions.run("mail", "folder", {} as MouseEvent, {} as HTMLElement)).equals(false)
	})
})

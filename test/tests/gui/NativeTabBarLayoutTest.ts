import o from "@tutao/otest"
import m, { Children } from "mithril"
import { object, replace } from "testdouble"
import { BackgroundColumnLayout } from "../../../src/ui/BackgroundColumnLayout"
import { MainStyles } from "../../../src/ui/main-styles"
import { Styles } from "../../../src/ui/styles"
import { theme } from "../../../src/ui/theme"
import { themes } from "../../../src/ui/builtinThemes"
import { IWindowFacade } from "../../../src/ui/IWindowFacade"
import { ClientDetector } from "../../../src/platform-kit/app-env/boot/ClientDetector"
import { PageView } from "../../../src/ui/base/PageView"

// Layout assertions require a real browser; jsdom does not calculate element geometry.
o.spec(
	"NativeTabBarLayout",
	browser(() => {
		let root: HTMLElement
		let previousStyle: HTMLElement | null
		let previousTheme: typeof theme
		o.beforeEach(() => {
			previousTheme = { ...theme }
			Object.assign(theme, themes().light)
			replace(ClientDetector.get(), "overflowAuto", "auto")
			previousStyle = document.getElementById("css-main")
			previousStyle?.remove()
			const styles = new Styles()
			styles.bodyWidth = 390
			styles.initialized = true
			replace(Styles, "get", () => styles)
			new MainStyles({ getBaseTheme: () => theme }, object<IWindowFacade>()).init()
			root = document.createElement("div")
			root.style.cssText = "position:relative;width:390px;height:844px;--native-tab-bar-height:83px"
			document.body.append(root)
		})
		o.afterEach(() => {
			m.render(root, [])
			root.remove()
			document.getElementById("css-main")?.remove()
			if (previousStyle) document.head.append(previousStyle)
			for (const key of Object.keys(theme)) delete theme[key]
			Object.assign(theme, previousTheme)
		})

		function render(content: Children, native = true) {
			m.render(root, [
				m(
					".view-columns.fill-absolute",
					m(BackgroundColumnLayout, {
						mobileHeader: () => m("div", { style: { height: "100px", flexShrink: 0 } }),
						desktopToolbar: () => null,
						columnLayout: content,
						columnLayoutWrapperClass: "min-height-0",
					}),
				),
				native ? m(".native-tab-bar-anchor") : null,
			])
		}

		function assertFullHeightAndReachableLastRow() {
			const scroll = root.querySelector<HTMLElement>("[data-scroll]")!
			const last = root.querySelector<HTMLElement>("[data-last]")!
			const bottom = root.getBoundingClientRect().bottom
			o(Math.round(scroll.getBoundingClientRect().bottom)).equals(Math.round(bottom))
			scroll.scrollTop = scroll.scrollHeight
			o(last.getBoundingClientRect().bottom <= bottom - 83).equals(true)
		}

		o("settings scrolls behind the glass and its final control can clear the bar", () => {
			render(
				m(".fill-absolute.scroll.pb-48", { "data-scroll": true }, [
					m("div", { style: { height: "1400px" } }),
					m("button", { "data-last": true }, "Last setting"),
				]),
			)
			assertFullHeightAndReachableLastRow()
		})

		o("the calendar grid fills the viewport while its final hour stays reachable", () => {
			render(
				m(".grid.height-100p.overflow-hidden", { style: { gridTemplateRows: "40px 1fr" } }, [
					m("div", "Weekdays"),
					m(".grid.scroll", { "data-scroll": true, style: { gridTemplateColumns: "40px 1fr" } }, [
						m("div", { style: { height: "2000px" } }, "Hours"),
						m("div", [m("div", { style: { height: "1960px" } }), m("div", { "data-last": true, style: { height: "40px" } }, "Last hour")]),
					]),
				]),
			)
			assertFullHeightAndReachableLastRow()
		})

		o("mail lists remain full height with an accessible last row", () => {
			render(
				m(
					".list-container.overflow-y-scroll.fill-absolute",
					{ "data-scroll": true },
					m("ul.list.rel", [m("li", { style: { height: "1400px" } }), m("li", { "data-last": true }, "Last mail")]),
				),
			)
			assertFullHeightAndReachableLastRow()
		})

		o("removing native navigation also removes its scroll clearance", () => {
			const content = () => m(".fill-absolute.scroll", { "data-scroll": true }, m("div", { style: { height: "1400px" } }))
			render(content())
			const withBar = root.querySelector<HTMLElement>("[data-scroll]")!.scrollHeight
			render(content(), false)
			o(withBar - root.querySelector<HTMLElement>("[data-scroll]")!.scrollHeight).equals(83)
		})

		o("the fixed month page fills the screen and can scroll its bottom week above the bar", () => {
			const page = m(".fill-absolute.flex.col", [m(".flex-grow"), m("div", { "data-last": true, style: { height: "100px" } }, "Last week")])
			render(
				m(
					".fill-absolute.flex.col.overflow-hidden.native-tab-bar-scroll",
					{ "data-scroll": true },
					m(PageView, {
						previousPage: { key: 1, nodes: null },
						currentPage: { key: 2, nodes: page },
						nextPage: { key: 3, nodes: null },
						onChangePage: () => {},
					}),
				),
			)
			assertFullHeightAndReachableLastRow()
		})

		o("nested scroll regions do not add a second clearance", () => {
			render(m(".fill-absolute.scroll", m(".scroll", { "data-nested": true }, "Nested table")))
			const nested = root.querySelector<HTMLElement>("[data-nested]")!
			o(getComputedStyle(nested, "::after").content).equals("none")
		})
	}),
)

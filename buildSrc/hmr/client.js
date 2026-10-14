import m from "mithril"
import { onRefresh, redraw } from "./runtime.js"

onRefresh(async () => {
	// Refresh stored style creators, without replaying MainStyles.init() and its listeners.
	const { Styles } = await import("../../src/ui/styles.ts")
	const styles = Styles.get()
	if (styles.initialized) for (const id of styles.styles.keys()) styles.updateStyle(id)
	redraw(m)
})

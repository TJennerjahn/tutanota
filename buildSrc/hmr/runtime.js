// Served only by the opt-in development server. No application state is serialized.
const modules = new Map()
const refreshers = new Set()
let updating
export const metrics = { updates: [], reloads: [], modules }

export function register(id, factories, signature) {
	if (!modules.has(id)) modules.set(id, { factories, signature })
}

export function invoke(id, key, scope, receiver, args) {
	try {
		return modules.get(id).factories[key](scope).apply(receiver, args)
	} catch (error) {
		if (!updating || updating.id !== id || updating.error) throw error
		updating.error = error
		modules.set(id, updating.previous)
		// Keep the exception out of Mithril's renderer: it can discard vnode state
		// when a view throws. Produce the previous view instead, then report the error.
		return invoke(id, key, scope, receiver, args)
	}
}

export function wrap(id, key, scope) {
	return function (...args) {
		return invoke(id, key, scope, this, args)
	}
}

export function install(id, factories, signature) {
	if (!modules.has(id)) return false
	if (modules.get(id).signature !== signature) throw new Error(`Reload required: ${id} has incompatible retained state`)
	modules.set(id, { factories, signature })
	return true
}

export function onRefresh(callback) {
	refreshers.add(callback)
	return () => refreshers.delete(callback)
}

export function redraw(m) {
	// Mithril 2.2's redraw.sync catches render exceptions and logs them. Capture
	// that synchronous error channel so a bad patch can roll back and show Vite's overlay.
	const original = console.error
	let failure
	console.error = (...args) => {
		if (args[0] instanceof Error) failure ??= args[0]
		original.apply(console, args)
	}
	try {
		m.redraw.sync()
	} finally {
		console.error = original
	}
	if (failure) throw failure
}

export async function refresh() {
	for (const callback of refreshers) await callback()
}

function reload(reason) {
	metrics.reloads.push(reason)
	console.info(`[Tuta HMR] Reload: ${reason}`)
	// Tuta's startup expects deep paths in the r parameter. Preserve its existing
	// authentication and beforeunload behavior instead of clearing close guards.
	const route = location.pathname + location.search + location.hash
	location.replace("/login?r=" + encodeURIComponent(route))
}

if (import.meta.hot) {
	globalThis.__tutaHmr = metrics
	let queue = Promise.resolve()
	import.meta.hot.on("tuta:update", (update) => {
		queue = queue
			.then(async () => {
				const patch = await import(/* @vite-ignore */ update.url)
				const previous = modules.get(update.id)
				if (previous && previous.signature !== patch.signature) {
					reload(`${update.id} has incompatible retained state`)
					return
				}
				if (!install(update.id, patch.default, patch.signature)) return
				updating = { id: update.id, previous }
				try {
					await refresh()
					if (updating.error) throw updating.error
				} catch (error) {
					// Restore the last implementation if rendering fails. This cannot undo
					// arbitrary application side effects, but permits a corrected save.
					modules.set(update.id, previous)
					try {
						await refresh()
					} catch {
						/* Keep the original error. */
					}
					throw error
				} finally {
					updating = undefined
				}
				// An empty native Vite update reloads on its first syntax-error recovery.
				// Close the overlay only after our own patch has rendered successfully.
				for (const overlay of document.querySelectorAll("vite-error-overlay")) overlay.close()
				await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
				const duration = Date.now() - update.started
				metrics.updates.push({ file: update.id, duration })
				if (metrics.updates.length > 1000) metrics.updates.shift()
				console.info(`[Tuta HMR] ${update.id}: ${duration}ms`)
			})
			.catch((error) => {
				console.error("[Tuta HMR] Update failed; reload may be needed", error)
				import.meta.hot.send("tuta:runtime-error", { message: error.message, stack: error.stack })
			})
	})
	import.meta.hot.on("tuta:reload", ({ reason }) => reload(reason))
}

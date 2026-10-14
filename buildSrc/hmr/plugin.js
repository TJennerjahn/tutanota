import path from "node:path"
import { candidate, instrument } from "./transform.js"

export function mithrilHmr(root, rebuildWorker = async () => false) {
	const snapshots = new Map()
	const patches = new Map()
	let revision = 0
	const identity = (file) => "/" + path.relative(root, file).split(path.sep).join("/")
	return {
		name: "tuta-mithril-state-preservation",
		enforce: "post",
		config() {
			// Chokidar otherwise drops a second save inside its 50ms change throttle.
			// Wait briefly for a complete write so fast saves converge to the last edit.
			return { server: { watch: { awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 10 } } } }
		},
		configureServer(server) {
			server.ws.on("tuta:runtime-error", (error, client) => {
				client.send({ type: "error", err: { ...error, plugin: "tuta-mithril-state-preservation" } })
			})
		},
		resolveId(id) {
			if (id === "/@tuta-hmr/runtime.js") return path.join(root, "buildSrc/hmr/runtime.js")
			if (id === "/@tuta-hmr/client.js") return path.join(root, "buildSrc/hmr/client.js")
		},
		load(id) {
			const token = new URLSearchParams(id.split("?")[1]).get("tuta-hmr-patch")
			if (token) return patches.get(token) ?? "throw new Error('HMR patch expired; reload the page')"
		},
		transform(code, id) {
			if (id.includes("?") || !id.startsWith(root + "/src/")) return
			if (!candidate(id, code)) {
				snapshots.delete(id)
				return
			}
			const result = instrument(code, identity(id))
			if (!result) {
				snapshots.delete(id)
				return
			}
			snapshots.set(id, result)
			return { code: result.code, map: result.map }
		},
		async handleHotUpdate(ctx) {
			const started = Date.now()
			const previous = snapshots.get(ctx.file)
			try {
				if (await rebuildWorker(ctx.file)) {
					ctx.server.ws.send("tuta:reload", { reason: "worker dependency changed" })
					return []
				}
				if (!ctx.file.startsWith(root + "/src/")) return
				if (!previous || /^\s*\/\/\s*@tuta-hmr-reload\s*$/m.test(await ctx.read())) {
					ctx.server.ws.send("tuta:reload", { reason: `${identity(ctx.file)} is outside a hot boundary` })
					return []
				}
				// Use the identical pipeline (including const-enum inlining and defines)
				// for initial loads and updates. transform() records the fresh snapshot.
				for (const module of ctx.modules) ctx.server.moduleGraph.invalidateModule(module)
				await ctx.server.transformRequest(identity(ctx.file))
				const next = snapshots.get(ctx.file)
				if (!next || previous.fingerprint !== next.fingerprint) {
					ctx.server.ws.send("tuta:reload", { reason: `${identity(ctx.file)} changed initialization, function shape, or captured bindings` })
					return []
				}
				const token = String(++revision)
				patches.set(token, { code: next.patch, map: next.patchMap })
				// Bound memory during long sessions; pending patches get ample time to load.
				if (patches.size > 256) patches.delete(patches.keys().next().value)
				snapshots.set(ctx.file, next)
				ctx.server.ws.send("tuta:update", { id: identity(ctx.file), url: `${identity(ctx.file)}?tuta-hmr-patch=${token}`, started })
			} catch (error) {
				ctx.server.ws.send({
					type: "error",
					err: { message: error.message, stack: error.stack, plugin: "tuta-mithril-state-preservation", id: ctx.file },
				})
			}
			return []
		},
	}
}

import fs from "fs-extra"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawn } from "node:child_process"
import { createServer } from "vite"
import { rolldown } from "rolldown"
import { dependencyMap } from "../RollupConfig.js"
import { prepareAssets } from "../DevBuild.js"
import { domainConfigs } from "../DomainConfigs.js"
import { buildArgon2, buildLibOqs } from "../buildWasm.js"
import { mithrilHmr } from "./plugin.js"
import { typeExports } from "./type-exports.js"

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)))
process.chdir(root)
const portArg = process.argv.indexOf("--port")
const port = portArg < 0 ? 5173 : Number(process.argv[portArg + 1])
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port requires an integer between 1 and 65535")
const assetDir = `cache/hmr/${port}/assets`
const stage = process.argv.includes("--test-backend") ? "test" : "prod"
const { version } = await fs.readJson("package.json")
await fs.ensureDir(assetDir)
console.time("[Tuta HMR] preparation")

await prepareAssets(stage, null, version, domainConfigs, assetDir, false)
for (const file of ["argon2.wasm", "liboqs.wasm", "crypto_primitives_bg.wasm"]) {
	if (await fs.pathExists(`build/${file}`)) await fs.copy(`build/${file}`, `${assetDir}/${file}`)
}
if (!(await fs.pathExists(`${assetDir}/argon2.wasm`))) await buildArgon2(path.resolve(assetDir))
if (!(await fs.pathExists(`${assetDir}/liboqs.wasm`))) await buildLibOqs(path.resolve(assetDir))
if (!(await fs.pathExists(`${assetDir}/crypto_primitives_bg.wasm`))) {
	await new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["make", path.resolve(assetDir)], { cwd: "src/platform-kit/crypto", stdio: "inherit" })
		child.on("error", reject)
		child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Crypto preparation exited ${code}`))))
	})
}

const tsPaths = (await fs.readJson("tsconfig_common.json")).compilerOptions.paths
const aliases = [
	...Object.entries(tsPaths).map(([find, [replacement]]) => ({
		find: new RegExp("^" + find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"),
		replacement: path.resolve(replacement),
	})),
	...Object.entries(dependencyMap)
		.sort(([a], [b]) => b.length - a.length)
		.map(([find, replacement]) => ({ find, replacement: path.resolve(replacement) })),
]
const workerFiles = new Set()
async function buildWorker() {
	const bundle = await rolldown({
		input: { worker: "src/applications/mail-app/workerUtils/worker/mail-worker.ts", "pow-worker": "src/applications/common/api/common/pow-worker.ts" },
		transform: { define: { LOAD_ASSERTIONS: "false", APP_TYPE: '"1"' } },
		external: ["fs"],
		plugins: [
			{
				name: "vendored-worker-dependencies",
				resolveId: (id) => (dependencyMap[id] ? path.resolve(dependencyMap[id]) : null),
				buildEnd() {
					for (const id of this.getModuleIds()) workerFiles.add(id)
				},
			},
		],
	})
	await bundle.write({ dir: assetDir, format: "esm", sourcemap: true, chunkFileNames: "[name]-chunk.js" })
	await bundle.close()
}
await buildWorker()
await fs.writeFile(`${assetDir}/worker-bootstrap.js`, 'import "./worker.js"\n')
const bootstrap = (await fs.readFile(`${assetDir}/index.js`, "utf8")).replace(
	"import('./app.js')",
	'await import("/@tuta-hmr/client.js");\nawait import("/src/applications/mail-app/app.ts")',
)
const html = (await fs.readFile(`${assetDir}/index.html`, "utf8"))
	.replace('<script src="polyfill.js" defer></script>', "")
	.replace('<script src="index.js" defer></script>', '<script type="module" src="/@tuta-hmr/bootstrap.js"></script>')

const server = await createServer({
	configFile: false,
	root,
	publicDir: path.resolve(assetDir),
	cacheDir: `cache/hmr/${port}/vite`,
	resolve: { alias: aliases, tsconfigPaths: true },
	define: { LOAD_ASSERTIONS: "false", APP_TYPE: '"1"' },
	optimizeDeps: {
		include: [
			"mithril",
			"mithril/stream",
			"dompurify",
			"jszip",
			"luxon",
			"qrcode-svg",
			"linkifyjs",
			"linkify-html",
			"cborg",
			"jsqr",
			"@fingerprintjs/botd",
			"@material/material-color-utilities",
		],
	},
	server: { host: "127.0.0.1", port, strictPort: true, watch: { ignored: ["**/build/**", "**/cache/**", "**/artifacts/**", "**/.git/**"] } },
	plugins: [
		typeExports(root),
		{
			name: "tuta-browser-bootstrap",
			resolveId(id) {
				if (id === "/@tuta-hmr/bootstrap.js") return "\0tuta-bootstrap"
			},
			load(id) {
				if (id === "\0tuta-bootstrap") return bootstrap
			},
			configureServer(devServer) {
				devServer.middlewares.use(async (req, res, next) => {
					const url = new URL(req.url, "http://localhost")
					if (url.pathname === "/@tuta-hmr/bootstrap.js") {
						res.setHeader("Content-Type", "application/javascript")
						return res.end(bootstrap)
					}
					if (url.pathname.endsWith(".wasm")) {
						const name = path.basename(url.pathname)
						if (["argon2.wasm", "liboqs.wasm", "crypto_primitives_bg.wasm"].includes(name)) {
							res.setHeader("Content-Type", "application/wasm")
							return res.end(await fs.readFile(`${assetDir}/${name}`))
						}
					}
					if (req.headers.accept?.includes("text/html") && !url.pathname.startsWith("/src/") && !url.pathname.startsWith("/@")) {
						if (url.pathname !== "/" && url.pathname !== "/login" && url.pathname !== "/index.html") {
							res.writeHead(302, { Location: "/login?r=" + encodeURIComponent(url.pathname + url.search) })
							return res.end()
						}
						res.setHeader("Content-Type", "text/html")
						return res.end(await devServer.transformIndexHtml(url.pathname, html))
					}
					next()
				})
			},
		},
		mithrilHmr(root, async (file) => {
			if (!workerFiles.has(file)) return false
			await buildWorker()
			return true
		}),
	],
})
await server.listen()
console.timeEnd("[Tuta HMR] preparation")
server.printUrls()
console.log(`[Tuta HMR] Complete browser Mail app, ${stage} backend. Production builds are unchanged.`)
let checker
if (!process.argv.includes("--no-types")) {
	const checkConfig = `cache/hmr/${port}/tsconfig.json`
	await fs.writeJson(checkConfig, {
		extends: path.join(root, "src/applications/tsconfig.combined-apps.json"),
		compilerOptions: { noEmit: true, composite: false, incremental: true, tsBuildInfoFile: path.resolve(`cache/hmr/${port}/types.tsbuildinfo`) },
		references: [],
	})
	checker = spawn(process.execPath, ["node_modules/typescript/bin/tsc", "--project", checkConfig, "--watch", "--preserveWatchOutput"], { stdio: "inherit" })
	checker.on("error", (error) => console.error("[Tuta HMR] Type checker could not start", error))
}
async function close() {
	checker?.kill()
	await server.close()
	process.exit()
}
process.on("SIGINT", close)
process.on("SIGTERM", close)

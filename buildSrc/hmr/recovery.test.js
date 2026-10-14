import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { chromium } from "@playwright/test"
import { mithrilHmr } from "./plugin.js"

// A separate source tree keeps deliberate syntax errors/reloads out of a user's app.
test("syntax/render errors recover, rapid saves converge, and incompatible edits reload with the route", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "tuta-hmr-"))
	const file = path.join(root, "src/Editor.js")
	const source = `import m from 'mithril';
export class Editor {
 constructor() { this.value = 'initial' }
 view() { return m('input.before', {value:this.value, oninput:e=>this.value=e.target.value}) }
}`
	let server, browser
	try {
		await fs.mkdir(path.join(root, "src"))
		await fs.mkdir(path.join(root, "buildSrc/hmr"), { recursive: true })
		await fs.copyFile(new URL("./runtime.js", import.meta.url), path.join(root, "buildSrc/hmr/runtime.js"))
		await fs.writeFile(file, source)
		await fs.writeFile(path.join(root, "index.html"), '<script type="module" src="/main.js"></script>')
		await fs.writeFile(
			path.join(root, "main.js"),
			`import m from 'mithril'; import {Editor} from './src/Editor.js';
import {onRefresh,redraw} from './buildSrc/hmr/runtime.js'; onRefresh(()=>redraw(m)); m.mount(document.body, Editor);`,
		)
		server = await createServer({
			configFile: false,
			root,
			logLevel: "silent",
			resolve: { alias: { mithril: fileURLToPath(new URL("../../libs/mithril.js", import.meta.url)) } },
			server: { host: "127.0.0.1", port: 0, fs: { allow: [root, fileURLToPath(new URL("../..", import.meta.url))] } },
			plugins: [mithrilHmr(root)],
		})
		await server.listen()
		browser = await chromium.launch({ headless: true })
		const page = await browser.newPage()
		await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/calendar/month/example`)
		await page.locator("input").fill("unsaved")
		const origin = await page.evaluate(() => performance.timeOrigin)
		await fs.writeFile(file, source + "\nconst broken = ;")
		await page.locator("vite-error-overlay").waitFor()
		assert.equal(await page.locator("input").inputValue(), "unsaved")
		await fs.writeFile(file, source.replace("input.before", "input.corrected"))
		await page.locator("input.corrected").waitFor()
		await page.locator("vite-error-overlay").waitFor({ state: "detached" })
		assert.equal(await page.locator("input").inputValue(), "unsaved")
		// A failed view rolls back its implementation, preserving the existing input.
		await page.waitForTimeout(150)
		await fs.writeFile(file, source.replace("return m(", "throw new Error('render probe'); return m("))
		await page.locator("vite-error-overlay").waitFor()
		assert.equal(await page.locator("input").inputValue(), "unsaved")
		await fs.writeFile(file, source.replace("input.before", "input.recovered"))
		await page.locator("input.recovered").waitFor()
		assert.equal(await page.evaluate(() => performance.timeOrigin), origin)
		// Several saves inside a watcher throttle interval must leave the final edit visible.
		for (let index = 0; index < 5; index++) {
			await fs.writeFile(file, source.replace("input.before", `input.burst${index}`))
			await page.waitForTimeout(10)
		}
		await page.locator("input.burst4").waitFor({ timeout: 5000 })
		assert.equal(await page.locator("input").inputValue(), "unsaved")
		await page.waitForTimeout(150)
		await fs.writeFile(file, source.replace("this.value = 'initial'", "this.value = 'new initialization'"))
		await page.waitForURL(/\/login\?r=/)
		assert.equal(new URL(page.url()).searchParams.get("r"), "/calendar/month/example")
		assert.notEqual(await page.evaluate(() => performance.timeOrigin), origin)
	} finally {
		await browser?.close()
		await server?.close()
		await fs.rm(root, { recursive: true, force: true })
	}
})

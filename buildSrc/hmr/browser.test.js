import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { chromium, firefox } from "@playwright/test"

// Run against a dedicated dev server; source probes are always restored.
const baseUrl = process.env.TUTA_HMR_URL ?? "http://127.0.0.1:5184"
const file = "src/applications/common/login/LoginForm.ts"

for (const [name, engine] of Object.entries({ chromium, firefox })) {
	test(`${name}: real LoginForm updates repeatedly without losing DOM, inputs or focus`, async () => {
		const original = await fs.readFile(file, "utf8")
		const browser = await engine.launch({ headless: true })
		const page = await browser.newPage()
		const errors = []
		page.on("pageerror", (error) => errors.push(error.message))
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text())
			if (message.text().includes("[Tuta HMR]")) console.log(name, message.text())
		})
		try {
			await page.goto(baseUrl)
			const email = page.getByRole("textbox", { name: "Email address", exact: true })
			await email.fill("hmr-check@example.invalid", { timeout: 60000 })
			await email.press("ArrowLeft")
			const state = await email.evaluate((element) => {
				window.__hmrInput = element
				return { timeOrigin: performance.timeOrigin, selection: element.selectionStart }
			})
			const durations = []
			for (let index = 0; index < 5; index++) {
				await page.waitForTimeout(150) // separate saves, outside the measured interval
				const started = Date.now()
				await fs.writeFile(file, original.replace('"form",', `"form.hmr-probe-${index}",`))
				await page.locator(`form.hmr-probe-${index}`).waitFor({ timeout: 10000 })
				durations.push(Date.now() - started)
				const current = await email.evaluate((element) => ({
					timeOrigin: performance.timeOrigin,
					value: element.value,
					selection: element.selectionStart,
					focused: document.activeElement === element,
					sameNode: window.__hmrInput === element,
				}))
				assert.deepEqual(current, { ...state, value: "hmr-check@example.invalid", focused: true, sameNode: true })
			}
			assert.deepEqual(errors, [])
			console.log(`${name} save-to-DOM observations: ${JSON.stringify(durations)}ms`)
			assert.ok(Math.max(...durations) < 1000, "warm UI updates must stay under 1 second")
		} finally {
			await fs.writeFile(file, original)
			await browser.close()
		}
	})

	test(`${name}: real ContactEditor retains an unsaved contact across component and shared-dialog updates`, async () => {
		const contactFile = "src/applications/mail-app/contacts/ContactEditor.ts"
		const dialogFile = "src/ui/base/Dialog.ts"
		const contactSource = await fs.readFile(contactFile, "utf8")
		const dialogSource = await fs.readFile(dialogFile, "utf8")
		const browser = await engine.launch({ headless: true })
		const page = await browser.newPage()
		try {
			await page.goto(baseUrl)
			await page.getByRole("textbox", { name: "Email address", exact: true }).waitFor({ timeout: 60000 })
			await page.evaluate(async () => {
				const { ContactEditor } = await import("/src/applications/mail-app/contacts/ContactEditor.ts")
				const noWrites = new Proxy(
					{},
					{
						get() {
							return () => {
								throw new Error("No backend writes in HMR fixture")
							}
						},
					},
				)
				window.__contactEditor = new ContactEditor(noWrites, null, "local-only")
				window.__contactEditor.show()
			})
			const firstName = page.getByRole("textbox", { name: "First name", exact: true })
			await firstName.fill("Unsaved HMR contact")
			await firstName.press("ArrowLeft")
			await firstName.evaluate((element) => {
				window.__hmrInput = element
			})
			const origin = await page.evaluate(() => performance.timeOrigin)
			await fs.writeFile(contactFile, contactSource.replace('"#contact-editor"', '"#contact-editor.hmr-contact-probe"'))
			await page.locator("#contact-editor.hmr-contact-probe").waitFor({ timeout: 10000 })
			assert.equal(await firstName.inputValue(), "Unsaved HMR contact")
			assert.equal(await firstName.evaluate((element) => window.__hmrInput === element && document.activeElement === element), true)
			await page.waitForTimeout(150)
			// Dialog.view is created inside its constructor, not on the prototype.
			await fs.writeFile(dialogFile, dialogSource.replace("const margin = size.spacing_12", "const margin = size.spacing_12 + 1"))
			await page.waitForFunction(() => window.__tutaHmr.updates.some((u) => u.file.endsWith("/Dialog.ts")), { timeout: 10000 })
			assert.equal(await firstName.inputValue(), "Unsaved HMR contact")
			assert.equal(await firstName.evaluate((element) => window.__hmrInput === element && document.activeElement === element), true)
			assert.equal(await page.evaluate(() => performance.timeOrigin), origin)
		} finally {
			await fs.writeFile(contactFile, contactSource)
			await fs.writeFile(dialogFile, dialogSource)
			await browser.close()
		}
	})

	test(`${name}: Squire instance, selection and undo survive HtmlEditor and generated-style updates`, async () => {
		const editorFile = "src/ui/editor/HtmlEditor.ts"
		const styleFile = "src/ui/main-styles.ts"
		const editorSource = await fs.readFile(editorFile, "utf8")
		const styleSource = await fs.readFile(styleFile, "utf8")
		const browser = await engine.launch({ headless: true })
		const page = await browser.newPage()
		try {
			await page.goto(baseUrl)
			await page.getByRole("textbox", { name: "Email address", exact: true }).waitFor({ timeout: 60000 })
			await page.evaluate(async () => {
				const { HtmlEditor } = await import("/src/ui/editor/HtmlEditor.ts")
				const { Dialog } = await import("/src/ui/base/Dialog.ts")
				window.__htmlEditor = new HtmlEditor({
					sanitizeFragment(html) {
						const template = document.createElement("template")
						template.innerHTML = html
						return { fragment: template.content }
					},
				})
				Dialog.largeDialog({ left: [], right: [] }, window.__htmlEditor).show()
			})
			const editor = page.locator(".text_editor[contenteditable=true]")
			await editor.click()
			await editor.pressSequentially("Keep this draft")
			assert.equal(await editor.textContent(), "Keep this draft")
			await editor.press("ArrowLeft")
			const before = await editor.evaluate((element) => {
				window.__hmrInput = element
				window.__squire = window.__htmlEditor.editor.squire
				return { text: element.textContent, offset: getSelection().anchorOffset, timeOrigin: performance.timeOrigin }
			})
			await fs.writeFile(editorFile, editorSource.replace('".html-editor"', '".html-editor.hmr-editor-probe"'))
			await page.locator(".hmr-editor-probe").waitFor({ timeout: 10000 })
			await page.waitForTimeout(150)
			await fs.writeFile(
				styleFile,
				styleSource.replace(
					"loadFonts()\n\t\t\treturn {",
					'loadFonts()\n\t\t\treturn {\n\t\t\t\t".html-editor": { outline: "1px solid rgb(1, 2, 3)" },',
				),
			)
			await page.waitForFunction(() => getComputedStyle(document.querySelector(".html-editor")).outlineColor === "rgb(1, 2, 3)", { timeout: 10000 })
			const after = await editor.evaluate((element) => ({
				text: element.textContent,
				offset: getSelection().anchorOffset,
				timeOrigin: performance.timeOrigin,
				sameNode: window.__hmrInput === element,
				sameEditor: window.__squire === window.__htmlEditor.editor.squire,
				focused: document.activeElement === element,
			}))
			assert.deepEqual(after, { ...before, sameNode: true, sameEditor: true, focused: true })
			await editor.press("Control+z")
			assert.notEqual(await editor.textContent(), before.text)
			await editor.press("Control+Shift+z")
			assert.equal(await editor.textContent(), before.text)
		} finally {
			await fs.writeFile(editorFile, editorSource)
			await fs.writeFile(styleFile, styleSource)
			await browser.close()
		}
	})
}

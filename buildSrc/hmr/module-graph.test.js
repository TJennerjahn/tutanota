import { test } from "node:test"
import assert from "node:assert/strict"
import { chromium, firefox } from "@playwright/test"

for (const [name, engine] of Object.entries({ chromium, firefox })) {
	test(`${name}: the authenticated Mail, Calendar, Contacts and Settings module graph links without initialization errors`, async () => {
		const browser = await engine.launch({ headless: true })
		try {
			for (let run = 0; run < 2; run++) {
				const page = await browser.newPage()
				await page.goto(process.env.TUTA_HMR_URL ?? "http://127.0.0.1:5184")
				await page.getByRole("textbox", { name: "Email address", exact: true }).waitFor({ timeout: 60000 })
				const result = await page.evaluate(async () => {
					try {
						await import("/src/applications/calendar-app/calendar/view/CalendarNotificationSender.ts")
						await import("/src/applications/mail-app/mail/view/MailView.ts")
						await import("/src/applications/calendar-app/calendar/view/CalendarView.ts")
						await import("/src/applications/mail-app/contacts/view/ContactView.ts")
						await import("/src/applications/mail-app/settings/SettingsView.ts")
						return "ok"
					} catch (error) {
						return String(error)
					}
				})
				assert.equal(result, "ok")
				await page.close()
			}
		} finally {
			await browser.close()
		}
	})
}

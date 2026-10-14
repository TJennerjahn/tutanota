import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { transformWithOxc } from "vite"
import { typeExports } from "./type-exports.js"

test("inlined cross-module enum values remain expressions in method calls and exponentiation", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "tuta-enum-"))
	try {
		const directory = path.join(root, "src/applications/mail-app")
		await fs.mkdir(directory, { recursive: true })
		await fs.writeFile(
			path.join(root, "tsconfig_common.json"),
			JSON.stringify({ compilerOptions: { target: "es2022", module: "es2022", moduleResolution: "bundler" } }),
		)
		await fs.writeFile(path.join(directory, "values.ts"), 'export const enum Value { Positive = 1, Negative = -2, Text = "hmr" }')
		const file = path.join(directory, "app.ts")
		const source = `import { Value } from './values';
export const result = [Value.Positive.toString(), Value["Positive"].toFixed(1), Value.Negative ** 2, Value.Text.toUpperCase()];`
		await fs.writeFile(file, source)
		const transformed = typeExports(root).transform(source, file)
		const output = await transformWithOxc(transformed.code, file)
		const module = await import("data:text/javascript;base64," + Buffer.from(output.code).toString("base64"))
		assert.deepEqual(module.result, ["1", "1.0", 4, "HMR"])
	} finally {
		await fs.rm(root, { recursive: true, force: true })
	}
})

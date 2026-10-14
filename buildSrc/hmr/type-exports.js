import ts from "typescript"
import MagicString from "magic-string"
import path from "node:path"
import fs from "node:fs"

// The existing bundled build tree-shakes legacy type re-exports without `type`.
// Native ESM needs them removed before linking. It also needs TS's cross-module
// const-enum inlining: Calendar's initialization cycle relies on those literals.
// The language service keeps the symbol graph warm between saves.
export function typeExports(root) {
	const config = ts.readConfigFile(path.join(root, "tsconfig_common.json"), ts.sys.readFile)
	const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options
	let program
	let checker
	const service = ts.createLanguageService({
		getCompilationSettings: () => ({ ...options, noLib: true, types: [] }),
		getScriptFileNames: () => [path.join(root, "src/applications/mail-app/app.ts")],
		getScriptVersion: (file) => {
			try {
				return String(fs.statSync(file).mtimeMs)
			} catch {
				return "missing"
			}
		},
		getScriptSnapshot: (file) => {
			const text = ts.sys.readFile(file)
			return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
		},
		getCurrentDirectory: () => root,
		getDefaultLibFileName: ts.getDefaultLibFilePath,
		fileExists: ts.sys.fileExists,
		readFile: ts.sys.readFile,
		readDirectory: ts.sys.readDirectory,
		directoryExists: ts.sys.directoryExists,
		getDirectories: ts.sys.getDirectories,
	})
	function update() {
		program = service.getProgram()
		checker = program.getTypeChecker()
	}
	return {
		name: "tuta-legacy-type-exports",
		enforce: "pre",
		transform(code, id) {
			if (!id.startsWith(root + "/src/") || id.includes("?") || !id.endsWith(".ts")) return
			if (!program || program.getSourceFile(id)?.text !== code) update()
			const source = program.getSourceFile(id)
			if (!source) return
			const result = new MagicString(code)
			let changed = false
			for (const node of source.statements) {
				if (!ts.isExportDeclaration(node) || !node.exportClause || !ts.isNamedExports(node.exportClause)) continue
				const values = node.exportClause.elements.filter((specifier) => {
					let symbol = checker.getSymbolAtLocation(specifier.name)
					if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
					return !specifier.isTypeOnly && (!symbol || !!(symbol.flags & ts.SymbolFlags.Value))
				})
				if (values.length === node.exportClause.elements.length) continue
				changed = true
				if (!values.length) result.remove(node.getStart(source), node.end)
				else result.overwrite(node.exportClause.getStart(source), node.exportClause.end, `{${values.map((n) => n.getText(source)).join(",")}}`)
			}
			function inlineConstants(node) {
				if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
					let symbol = checker.getSymbolAtLocation(node.expression)
					if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
					if (symbol?.flags & ts.SymbolFlags.ConstEnum) {
						const value = checker.getConstantValue(node)
						if (value !== undefined) {
							// Preserve the member access as a complete expression: a bare numeric
							// replacement produces invalid `1.toString()` or changes `(-2) ** 2`.
							result.overwrite(node.getStart(source), node.end, `(${JSON.stringify(value)})`)
							changed = true
							return
						}
					}
				}
				ts.forEachChild(node, inlineConstants)
			}
			inlineConstants(source)
			if (changed) return { code: result.toString(), map: result.generateMap({ source: id, includeContent: true, hires: true }) }
		},
	}
}

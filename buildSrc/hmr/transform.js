import ts from "typescript"
import MagicString, { Bundle } from "magic-string"
import { createHash } from "node:crypto"

const runtimeUrl = "/@tuta-hmr/runtime.js"
const lifecycle = new Set(["oninit", "oncreate", "onupdate", "onbeforeupdate", "onremove", "onbeforeremove", "init"])

/** Instrument executable functions, keeping their original lexical environments alive.
 * Updates contain factories only: evaluating an update never repeats module initialization.
 * A changed capture set, signature, or initialization statement requires a reload.
 */
export function instrument(code, filename) {
	const source = ts.createSourceFile(filename + ".js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
	if (source.parseDiagnostics.length) throw new Error(ts.flattenDiagnosticMessageText(source.parseDiagnostics[0].messageText, "\n"))
	const host = ts.createCompilerHost({ allowJs: true, noLib: true, noResolve: true })
	host.getSourceFile = (name) => (name === source.fileName ? source : undefined)
	const program = ts.createProgram([source.fileName], { allowJs: true, noLib: true, noResolve: true }, host)
	const checker = program.getTypeChecker()
	const functions = new Map()
	const reasons = []
	let serial = 0
	const isFunction = (node) => ts.isFunctionLike(node) && node.body != null && !ts.isConstructorDeclaration(node)
	const inside = (node, parent) => node.pos >= parent.pos && node.end <= parent.end
	function valueReference(node) {
		const p = node.parent
		if (ts.isPropertyAccessExpression(p) && p.name === node) return false
		if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p)) && p.name === node) return false
		if (ts.isBindingElement(p) && p.propertyName === node) return false
		if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false
		return true
	}
	function symbolFor(node) {
		return ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
	}
	function collect(node) {
		if (isFunction(node)) {
			let unsafe = false
			function inspect(child) {
				if (
					child.kind === ts.SyntaxKind.SuperKeyword ||
					ts.isPrivateIdentifier(child) ||
					(ts.isMetaProperty(child) && child.keywordToken === ts.SyntaxKind.NewKeyword) ||
					(ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === "eval")
				)
					unsafe = true
				ts.forEachChild(child, inspect)
			}
			inspect(node)
			if (unsafe)
				reasons.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, reason: "super, private fields, new.target, or eval" })
			else {
				const captures = new Map()
				let lexicalThis = false
				let lexicalArguments = false
				function scan(child, ownsThis = false) {
					if (child !== node && ts.isFunctionLike(child) && !ts.isArrowFunction(child)) ownsThis = true
					if (ts.isArrowFunction(node) && !ownsThis && child.kind === ts.SyntaxKind.ThisKeyword) lexicalThis = true
					if (ts.isIdentifier(child) && valueReference(child)) {
						if (ts.isArrowFunction(node) && !ownsThis && child.text === "arguments") lexicalArguments = true
						const symbol = symbolFor(child)
						if (symbol?.declarations?.some((d) => !inside(d, node)) && !captures.has(symbol)) {
							captures.set(symbol, { name: child.text, key: `v${captures.size}` })
						}
					}
					ts.forEachChild(child, (c) => scan(c, ownsThis))
				}
				scan(node)
				const stableCaptures = new Map([...captures].sort(([, a], [, b]) => a.name.localeCompare(b.name)))
				let index = 0
				for (const capture of stableCaptures.values()) capture.key = `v${index++}`
				functions.set(node, { node, id: String(serial++), captures: stableCaptures, lexicalThis, lexicalArguments })
			}
		}
		ts.forEachChild(node, collect)
	}
	collect(source)
	if (!functions.size) return null
	const moduleId = filename
	const q = JSON.stringify
	function reference(name, symbol, parent) {
		const captured = parent?.captures.get(symbol)
		return captured ? `__tuta_scope.${captured.key}` : name
	}
	function environment(info, parent) {
		const entries = []
		for (const [symbol, { name, key }] of info.captures) {
			const value = reference(name, symbol, parent)
			entries.push(`get ${key}(){return ${value}}`)
			const immutable = symbol.declarations.some(
				(d) =>
					ts.isImportSpecifier(d) ||
					ts.isImportClause(d) ||
					ts.isNamespaceImport(d) ||
					(ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const),
			)
			if (!immutable) entries.push(`set ${key}(__value){${value}=__value}`)
		}
		if (info.lexicalThis) entries.push(`self:${parent?.lexicalThis ? "__tuta_scope.self" : "this"}`)
		if (info.lexicalArguments) entries.push(`args:${parent?.lexicalArguments ? "__tuta_scope.args" : "arguments"}`)
		return `{${entries.join(",")}}`
	}
	function wrapper(info, parent) {
		const node = info.node
		const env = environment(info, parent)
		if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
			return `__tuta_hot.wrap(${q(moduleId)},${q(info.id)},${env})`
		}
		const copy = new MagicString(code.slice(node.getStart(source), node.end))
		const offset = node.getStart(source)
		const accessor = ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)
		const args = ts.isGetAccessorDeclaration(node) ? "[]" : ts.isSetAccessorDeclaration(node) ? "[__tuta_value]" : "__tuta_args"
		const parameters = accessor ? (node.parameters.length ? "__tuta_value" : "") : "...__tuta_args"
		if (node.parameters.pos === node.parameters.end) copy.appendLeft(node.parameters.pos - offset, parameters)
		else copy.overwrite(node.parameters.pos - offset, node.parameters.end - offset, parameters)
		copy.overwrite(
			node.body.getStart(source) - offset,
			node.body.end - offset,
			`{return ${node.asteriskToken ? "yield* " : ""}__tuta_hot.invoke(${q(moduleId)},${q(info.id)},${env},this,${args});}`,
		)
		return copy.toString()
	}
	function render(node, info, start = node.getStart(source), end = node.end) {
		const result = new MagicString(code, { filename }).snip(start, end)
		function visit(child) {
			if (child !== node && functions.has(child)) {
				result.overwrite(child.getStart(source), child.end, wrapper(functions.get(child), info))
				return
			}
			if (info && ts.isIdentifier(child) && valueReference(child)) {
				const captured = info.captures.get(symbolFor(child))
				if (captured) {
					const value = `__tuta_scope.${captured.key}`
					result.overwrite(child.getStart(source), child.end, ts.isShorthandPropertyAssignment(child.parent) ? `${child.text}: ${value}` : value)
				} else if (info.lexicalArguments && child.text === "arguments") {
					result.overwrite(child.getStart(source), child.end, "__tuta_scope.args")
				}
			} else if (info?.lexicalThis && child.kind === ts.SyntaxKind.ThisKeyword) {
				result.overwrite(child.getStart(source), child.end, "__tuta_scope.self")
			}
			ts.forEachChild(child, visit)
		}
		visit(node)
		return result
	}
	const definitions = []
	const signatures = []
	for (const info of functions.values()) {
		const node = info.node
		let callTarget = node
		while (ts.isParenthesizedExpression(callTarget.parent)) callTarget = callTarget.parent
		const immediatelyInvoked = ts.isCallExpression(callTarget.parent) && callTarget.parent.expression === callTarget
		const params = node.parameters.map((p) => render(p, info))
		const body = render(node.body, info)
		const asyncPrefix = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ? "async " : ""
		definitions.push({
			info,
			params,
			body,
			prefix: ts.isArrowFunction(node)
				? `${asyncPrefix}(`
				: `${asyncPrefix}function${node.asteriskToken ? "*" : ""} ${(ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.name ? node.name.text : ""}(`,
		})
		signatures.push({
			id: info.id,
			kind: node.kind,
			name: node.name?.getText(source),
			params: node.parameters.map((p) => p.getText(source)),
			captures: [...info.captures.values()].map((c) => c.name),
			lexicalThis: info.lexicalThis,
			lexicalArguments: info.lexicalArguments,
			asyncPrefix,
			generator: !!node.asteriskToken,
			lifecycle: lifecycle.has(node.name?.getText(source)) || immediatelyInvoked ? body.toString() : null,
		})
	}
	const skeleton = render(source, null, 0)
	const fingerprint = JSON.stringify({ skeleton: skeleton.toString(), signatures })
	const signature = createHash("sha256").update(fingerprint).digest("hex")
	function output(patch) {
		const bundle = new Bundle({ separator: "" })
		bundle.append(`import * as __tuta_hot from ${q(runtimeUrl)};\n`)
		bundle.append(patch ? `export const signature=${q(signature)};\nexport default ` : `__tuta_hot.register(${q(moduleId)},`)
		bundle.append("{")
		for (const [index, { info, params, body, prefix }] of definitions.entries()) {
			if (index) bundle.append(",\n")
			bundle.append(`${q(info.id)}:(__tuta_scope)=>(${prefix}`)
			for (const [i, param] of params.entries()) {
				if (i) bundle.append(",")
				bundle.addSource(param)
			}
			bundle.append(ts.isArrowFunction(info.node) ? ")=>" : ")")
			bundle.addSource(body)
			bundle.append(")")
		}
		bundle.append(patch ? "};" : `},${q(signature)});\n`)
		if (!patch) bundle.addSource(skeleton)
		return { code: bundle.toString(), map: bundle.generateMap({ includeContent: true, hires: true }) }
	}
	const initial = output(false)
	const patch = output(true)
	return {
		code: initial.code,
		map: initial.map,
		patch: patch.code,
		patchMap: patch.map,
		fingerprint,
		functions: functions.size,
		reasons,
	}
}

export function candidate(filename, source) {
	return (
		/\.[jt]s$/.test(filename) &&
		!filename.includes("/buildSrc/") &&
		!/(?:\/app|\/calendar-app|\/drive-app)\.ts$/.test(filename) &&
		(/from\s*["']mithril["']/.test(source) || /\.registerStyle\(/.test(source) || filename.endsWith("/ui/main-styles.ts"))
	)
}

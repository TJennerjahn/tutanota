import { test } from "node:test"
import assert from "node:assert/strict"
import { instrument } from "./transform.js"
import * as runtime from "./runtime.js"
import { SourceMap } from "node:module"

let serial = 0
const runtimeImport = new URL("./runtime.js", import.meta.url).href
async function load(text) {
	return import("data:text/javascript;base64," + Buffer.from(text.replaceAll("/@tuta-hmr/runtime.js", runtimeImport)).toString("base64"))
}
async function scenario(source, replacement) {
	const id = `fixture-${serial++}`
	const before = instrument(source, id)
	const module = await load(before.code)
	const after = instrument(replacement, id)
	return {
		module,
		before,
		after,
		update: async () => {
			const patch = await load(after.patch)
			return runtime.install(id, patch.default, patch.signature)
		},
	}
}

test("updates retained methods, bound callbacks, constructor closures and local form state without construction", async () => {
	const source = `let constructions = 0;
	 export class Editor {
	   constructor(value) { constructions++; this.text=value; let count=1; this.form=()=>this.text+':'+count+':before'; this.inc=()=>count++; this.bound=this.view.bind(this); this.pages={page:this.view}; }
	   view() { return this.text+':before'; }
	 }
	 export const editor = new Editor('initial');
	 export const constructionCount=()=>constructions;`
	const s = await scenario(source, source.replaceAll("before", "after"))
	assert.equal(s.before.fingerprint, s.after.fingerprint)
	const e = s.module.editor
	e.text = "unsaved"
	e.inc()
	const bound = e.bound
	const form = e.form
	await s.update()
	assert.equal(e.view(), "unsaved:after")
	assert.equal(bound(), "unsaved:after")
	assert.equal(e.pages.page.call(e), "unsaved:after")
	assert.equal(form(), "unsaved:2:after")
	assert.equal(s.module.constructionCount(), 1)
})

test("nested closures retain separate mutable environments and use fresh bodies", async () => {
	const source = `export function form(initial) { let value=initial; const read=()=>({value,label:'before'}); return {read, set: (next)=>value=next}; }`
	const s = await scenario(source, source.replace("before", "after"))
	const a = s.module.form("a"),
		b = s.module.form("b")
	a.set("edited")
	await s.update()
	assert.deepEqual(a.read(), { value: "edited", label: "after" })
	assert.deepEqual(b.read(), { value: "b", label: "after" })
})

test("default arguments execute once; async, generators, accessors and lexical this work", async () => {
	const source = `let count=0; export function f(value=++count){return value};
	 export class C { value=2; get number(){return this.value}; set number(value){this.value=value}; async run(){return this.value}; *items(){yield this.value}; constructor(){this.arrow=()=>this.value;} }`
	const s = await scenario(source, source)
	assert.equal(s.module.f(), 1)
	assert.equal(s.module.f(), 2)
	const c = new s.module.C()
	c.number = 7
	assert.equal(c.number, 7)
	assert.equal(c.arrow.call({ value: 100 }), 7)
	assert.equal(await c.run(), 7)
	assert.deepEqual([...c.items()], [7])
})

test("initializers, imports, new captures and lifecycle edits invalidate; callback bodies do not", () => {
	const source = `import m from 'mithril'; const init=1; const other=2; export class C { oncreate(){window.count++; this.draw=()=>m('div','before')} view(){return m('div',init)} }`
	const before = instrument(source, "classification")
	for (const next of [
		source.replace("init=1", "init=3"),
		source.replace("mithril", "other"),
		source.replace("'div',init", "'div',other"),
		source.replace("count++", "count--"),
	]) {
		assert.notEqual(instrument(next, "classification").fingerprint, before.fingerprint)
	}
	assert.equal(instrument(source.replace("before", "after"), "classification").fingerprint, before.fingerprint)
})

test("CSS selectors, colors and prose do not look like private fields or super expressions", async () => {
	const source = `export const style=()=>({'#editor':{color:'#fff',content:'super useful'}}); export function recursive(n){return n ? recursive(n-1)+1 : 0}`
	const s = await scenario(source, source.replace("#fff", "#000"))
	assert.equal(s.before.fingerprint, s.after.fingerprint)
	const style = s.module.style
	await s.update()
	assert.equal(style()["#editor"].color, "#000")
	assert.equal(s.module.recursive(5), 5)
})

test("clients that declined an incompatible reload reject later patches with another capture layout", async () => {
	const source = `let a=1,b=2; export const read=()=>a`
	const s = await scenario(source, source.replace("()=>a", "()=>b"))
	await assert.rejects(s.update, /incompatible retained state/)
	assert.equal(s.module.read(), 1)
})

test("generated implementations map back to their original function bodies", () => {
	const source = "export function view() {\n  return 'mapped marker';\n}\n"
	const result = instrument(source, "/src/MapFixture.js")
	for (const [code, map] of [
		[result.code, result.map],
		[result.patch, result.patchMap],
	]) {
		const prefix = code.slice(0, code.indexOf("mapped marker"))
		const lines = prefix.split("\n")
		const entry = new SourceMap(JSON.parse(map.toString())).findEntry(lines.length - 1, lines.at(-1).length)
		assert.equal(entry.originalSource, "/src/MapFixture.js")
		assert.equal(entry.originalLine, 1)
		assert.equal(entry.originalColumn, 10)
	}
})
